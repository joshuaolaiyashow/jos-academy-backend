import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OnboardingStep, Prisma } from '../generated/prisma/client';
import { FileUploadService } from '../file-upload/file-upload.service';
import {
  academicDocumentFolder,
  assertAcademicDocumentImage,
} from './academic-document';
import { SaveOnboardingDto } from './dto/save-onboarding.dto';
import {
  AssessmentAnswerDto,
  CreateAssessmentQuestionDto,
  UpdateAssessmentQuestionDto,
} from './dto/assessment-question.dto';
import {
  ASSESSMENT_QUESTION_COUNT,
  ASSESSMENT_SETTING_ID,
} from './assessment.constants';
import {
  categoriesByName,
  parseQuestionRow,
  type ImportedQuestion,
} from './parse-question-row';
import { pickAssessmentQuestionIds } from './pick-assessment-questions';
import {
  buildQuestionImportTemplate,
  type ImportTemplate,
} from './question-import-template';

// What a student sees of a question: never the answer.
const STUDENT_QUESTION_SELECT = {
  id: true,
  subject: true,
  prompt: true,
  options: true,
} as const;

export type QuestionImportResult = {
  created: number;
  updated: number;
  errors: { row: number; message: string }[];
};

type GradedAnswer = {
  questionId: string;
  selectedOptionId: string | null;
  isCorrect: boolean;
};

const ASSESSMENT_RESULT_FIELDS = [
  'assessmentScore',
  'assessmentTotal',
  'assessmentQuestionIds',
  'assessmentInterests',
] as const;

/** A student's own view of their profile: their picks come back, the marking never does. */
const withoutAssessmentResult = <T extends Record<string, unknown>>(
  onboarding: T,
) => {
  const visible = Object.fromEntries(
    Object.entries(onboarding).filter(
      ([field]) =>
        !(ASSESSMENT_RESULT_FIELDS as readonly string[]).includes(field),
    ),
  );
  const answers = Array.isArray(onboarding.assessmentAnswers)
    ? (onboarding.assessmentAnswers as GradedAnswer[]).map(
        ({ questionId, selectedOptionId }) => ({
          questionId,
          selectedOptionId,
        }),
      )
    : onboarding.assessmentAnswers;
  return { ...visible, assessmentAnswers: answers };
};

const sameInterests = (saved: string[], requested: string[]): boolean =>
  saved.length === requested.length &&
  [...saved].sort().join(',') === [...requested].sort().join(',');

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fileUpload: FileUploadService,
  ) {}

  /** The learner's saved profile, or a not-completed stub when they haven't started. */
  async getMine(userId: string) {
    const onboarding = await this.prisma.studentOnboarding.findUnique({
      where: { userId },
    });
    if (!onboarding) {
      return { isCompleted: false, currentStep: OnboardingStep.INTERESTS };
    }
    return withoutAssessmentResult(onboarding);
  }

  /** Stores one result image under the student's own folder; the key goes into the saved profile. */
  async uploadAcademicDocument(userId: string, file: Express.Multer.File) {
    assertAcademicDocumentImage(file);
    const uploaded = await this.fileUpload.uploadFile(
      file,
      academicDocumentFolder(userId),
    );
    return { fileKey: uploaded.key, fileName: file.originalname };
  }

  /** Saves the full learning profile and marks onboarding complete. Safe to call again to update it. */
  async save(userId: string, dto: SaveOnboardingDto) {
    const ownFolder = `${academicDocumentFolder(userId)}/`;
    if (
      dto.academicDocuments?.some(
        (document) => !document.fileKey.startsWith(ownFolder),
      )
    ) {
      throw new BadRequestException(
        'Upload each result before saving; a record can only point at your own uploads.',
      );
    }

    const workSamples = dto.workSamples as Prisma.InputJsonValue | undefined;
    const firstSampleUrl = dto.workSamples?.find(
      (sample) => typeof sample.url === 'string',
    )?.url as string | undefined;

    const data = {
      interests: dto.interests ?? [],
      otherInterest: dto.otherInterest,
      educationLevel: dto.educationLevel,
      institutionName: dto.institutionName,
      currentClassOrLevel: dto.currentClassOrLevel,
      expectedGraduationYear: dto.expectedGraduationYear,
      practicalExperience: dto.practicalExperience,
      workSamples,
      workPortfolioUrl: firstSampleUrl,
      academicBackgroundType: dto.academicBackgroundType,
      academicDocuments: dto.academicDocuments?.map((document) => ({
        ...document,
      })),
      ...(await this.gradeAssessment(userId, dto.assessmentAnswers)),
      currentStep: OnboardingStep.DONE,
      isCompleted: true,
      completedAt: new Date(),
    };

    const saved = await this.prisma.studentOnboarding.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return withoutAssessmentResult(saved);
  }

  /** "8 of 15 correct" for the Academy team, or null when the student took no quiz. */
  async getAssessmentSummary(userId: string): Promise<string | null> {
    const onboarding = await this.prisma.studentOnboarding.findUnique({
      where: { userId },
      select: { assessmentScore: true, assessmentTotal: true },
    });
    if (onboarding?.assessmentScore === null || !onboarding) return null;
    return `${onboarding.assessmentScore} of ${onboarding.assessmentTotal} correct`;
  }

  /** Each question the student was served, what they picked and whether it was right. */
  async getAssessmentAnswers(userId: string) {
    const onboarding = await this.prisma.studentOnboarding.findUnique({
      where: { userId },
      select: { assessmentAnswers: true },
    });
    const answers = Array.isArray(onboarding?.assessmentAnswers)
      ? (onboarding.assessmentAnswers as GradedAnswer[])
      : [];
    const questions = await this.prisma.assessmentQuestion.findMany({
      where: { id: { in: answers.map((answer) => answer.questionId) } },
      select: { id: true, code: true, prompt: true, correctOptionId: true },
    });
    const byId = new Map(questions.map((question) => [question.id, question]));
    return answers.map((answer) => {
      const question = byId.get(answer.questionId);
      return {
        id: answer.questionId,
        code: question?.code ?? null,
        question: question?.prompt ?? 'Question since deleted',
        answer: answer.selectedOptionId?.toUpperCase() ?? null,
        correctAnswer: question?.correctOptionId?.toUpperCase() ?? null,
        isCorrect: answer.isCorrect,
      };
    });
  }
  /**
   * The student's own random set for the interests they picked. The set is saved, so reloading or coming back
   * shows the same questions; picking different interests draws a new set.
   */
  async getAssessmentFor(userId: string, interests: string[]) {
    const saved = await this.prisma.studentOnboarding.findUnique({
      where: { userId },
      select: { assessmentQuestionIds: true, assessmentInterests: true },
    });
    const reuse =
      saved !== null &&
      saved.assessmentQuestionIds.length > 0 &&
      sameInterests(saved.assessmentInterests, interests);
    const questionIds = reuse
      ? saved.assessmentQuestionIds
      : await this.drawQuestionIds(userId, interests);

    const questions = await this.prisma.assessmentQuestion.findMany({
      where: { id: { in: questionIds } },
      select: STUDENT_QUESTION_SELECT,
    });
    const byId = new Map(questions.map((question) => [question.id, question]));
    return questionIds.flatMap((id) => byId.get(id) ?? []);
  }

  private async drawQuestionIds(userId: string, interests: string[]) {
    const [pool, count] = await Promise.all([
      this.prisma.assessmentQuestion.findMany({
        where: { isActive: true, categoryId: { not: null } },
        select: { id: true, categoryId: true },
      }),
      this.getQuestionCount(),
    ]);
    const questionIds = pickAssessmentQuestionIds(pool, interests, count);
    const served = {
      assessmentQuestionIds: questionIds,
      assessmentInterests: interests,
    };
    await this.prisma.studentOnboarding.upsert({
      where: { userId },
      create: { userId, ...served },
      update: served,
    });
    return questionIds;
  }

  /**
   * Marks the answers against the set this student was served; answers to anything else are dropped.
   * The student never sees the result: the Academy team reads it in JOS Workspace.
   */
  private async gradeAssessment(
    userId: string,
    answers: AssessmentAnswerDto[] | undefined,
  ) {
    if (!answers?.length) return {};
    const saved = await this.prisma.studentOnboarding.findUnique({
      where: { userId },
      select: { assessmentQuestionIds: true },
    });
    const servedIds = saved?.assessmentQuestionIds ?? [];
    const keys = await this.prisma.assessmentQuestion.findMany({
      where: { id: { in: servedIds } },
      select: { id: true, correctOptionId: true },
    });
    const correctById = new Map(
      keys.map((key) => [key.id, key.correctOptionId]),
    );
    const chosenById = new Map(
      answers.map((answer) => [answer.questionId, answer.selectedOptionId]),
    );
    const graded: GradedAnswer[] = servedIds.map((questionId) => {
      const selectedOptionId = chosenById.get(questionId) ?? null;
      const correctOptionId = correctById.get(questionId) ?? null;
      return {
        questionId,
        selectedOptionId,
        isCorrect:
          selectedOptionId !== null && selectedOptionId === correctOptionId,
      };
    });
    return {
      assessmentAnswers: graded as unknown as Prisma.InputJsonValue,
      assessmentScore: graded.filter((answer) => answer.isCorrect).length,
      assessmentTotal: servedIds.length,
      assessmentCompleted: servedIds.length > 0,
    };
  }

  async getQuestionCount(): Promise<number> {
    const setting = await this.prisma.assessmentSetting.findUnique({
      where: { id: ASSESSMENT_SETTING_ID },
    });
    return setting?.questionCount ?? ASSESSMENT_QUESTION_COUNT.DEFAULT;
  }

  async getAssessmentSetting() {
    const setting = await this.prisma.assessmentSetting.findUnique({
      where: { id: ASSESSMENT_SETTING_ID },
    });
    return (
      setting ?? {
        id: ASSESSMENT_SETTING_ID,
        questionCount: ASSESSMENT_QUESTION_COUNT.DEFAULT,
        updatedAt: null,
      }
    );
  }

  /** Applies to students who haven't been served a set yet; saved sets keep their size. */
  updateAssessmentSetting(questionCount: number) {
    return this.prisma.assessmentSetting.upsert({
      where: { id: ASSESSMENT_SETTING_ID },
      create: { id: ASSESSMENT_SETTING_ID, questionCount },
      update: { questionCount },
    });
  }

  async getImportTemplate(): Promise<ImportTemplate> {
    const categories = await this.prisma.category.findMany({
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return buildQuestionImportTemplate(
      categories.map((category) => category.name),
    );
  }

  /**
   * Bulk upload from the question sheet: a row whose code exists updates that question, any other adds one.
   * Bad rows are reported by number (1 = the first data row of this chunk) and the good rows still save.
   */
  async importQuestions(
    rows: Record<string, unknown>[],
  ): Promise<QuestionImportResult> {
    const errors: QuestionImportResult['errors'] = [];
    const questions = new Map<string, ImportedQuestion>();
    const categories = categoriesByName(
      await this.prisma.category.findMany({ select: { id: true, name: true } }),
    );
    rows.forEach((row, index) => {
      const parsed = parseQuestionRow(row, categories);
      if ('errors' in parsed) {
        errors.push({ row: index + 1, message: parsed.errors.join('; ') });
      } else if (questions.has(parsed.question.code)) {
        errors.push({
          row: index + 1,
          message: `Code ${parsed.question.code} appears more than once`,
        });
      } else {
        questions.set(parsed.question.code, parsed.question);
      }
    });

    const codes = [...questions.keys()];
    const existing = await this.prisma.assessmentQuestion.findMany({
      where: { code: { in: codes } },
      select: { code: true },
    });
    await this.prisma.$transaction(
      [...questions.values()].map(({ options, ...question }) => {
        const data = {
          ...question,
          options: options as unknown as Prisma.InputJsonValue,
        };
        return this.prisma.assessmentQuestion.upsert({
          where: { code: question.code },
          create: data,
          update: data,
        });
      }),
    );
    return {
      created: codes.length - existing.length,
      updated: existing.length,
      errors,
    };
  }

  listAllQuestions() {
    return this.prisma.assessmentQuestion.findMany({
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createQuestion(dto: CreateAssessmentQuestionDto) {
    const category = await this.requireCategory(dto.categoryId);
    const order = dto.order ?? (await this.prisma.assessmentQuestion.count());
    return this.prisma.assessmentQuestion.create({
      data: {
        code: dto.code.trim().toUpperCase(),
        categoryId: category.id,
        subject: dto.subject?.trim() ?? category.name,
        prompt: dto.prompt.trim(),
        options: dto.options as unknown as Prisma.InputJsonValue,
        correctOptionId: dto.correctOptionId,
        order,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateQuestion(id: string, dto: UpdateAssessmentQuestionDto) {
    await this.requireQuestion(id);
    const category = dto.categoryId
      ? await this.requireCategory(dto.categoryId)
      : undefined;
    return this.prisma.assessmentQuestion.update({
      where: { id },
      data: {
        code: dto.code?.trim().toUpperCase(),
        categoryId: category?.id,
        subject: dto.subject?.trim() ?? category?.name,
        prompt: dto.prompt?.trim(),
        options: dto.options as unknown as Prisma.InputJsonValue | undefined,
        correctOptionId: dto.correctOptionId,
        order: dto.order,
        isActive: dto.isActive,
      },
    });
  }

  async deleteQuestion(id: string) {
    await this.requireQuestion(id);
    await this.prisma.assessmentQuestion.delete({ where: { id } });
    return { message: 'Question deleted' };
  }

  private async requireCategory(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!category)
      throw new BadRequestException('That category no longer exists');
    return category;
  }

  private async requireQuestion(id: string) {
    const question = await this.prisma.assessmentQuestion.findUnique({
      where: { id },
    });
    if (!question) throw new NotFoundException('Question not found');
    return question;
  }
}
