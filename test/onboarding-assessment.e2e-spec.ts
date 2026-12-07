import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { UserRole } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  authHeader as auth,
  createE2eApp,
  seedUser,
  startWorkspaceRealm,
  type SeededUser,
  type WorkspaceRealm,
} from './e2e-helpers';

type ServedQuestion = {
  id: string;
  options: { id: string }[];
  correctOptionId?: string;
};

const sheetRow = (code: string, category: string, correct = 'B') => ({
  Code: code,
  Category: category,
  Question: `Question ${code}?`,
  'Option A': 'One',
  'Option B': 'Two',
  'Option C': 'Three',
  'Option D': 'Four',
  'Correct answer': correct,
  Active: 'TRUE',
});

describe('Onboarding assessment (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let realm: WorkspaceRealm;
  let manager: Record<string, string>;
  let student: SeededUser;
  let robotics: string;
  let aerospace: string;

  const http = () => request(app.getHttpServer());
  const served = (user: SeededUser, interests: string[]) =>
    http()
      .get('/onboarding/assessment-questions')
      .query({ interests: interests.join(',') })
      .set(auth(user))
      .expect(200);

  beforeAll(async () => {
    realm = await startWorkspaceRealm();
    manager = await realm.asWorkspace([
      'assessment:manage',
      'assessment-settings:manage',
    ]);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    student = await seedUser(app, 'assessment-student', UserRole.USER);
    await prisma.assessmentSetting.deleteMany();
    robotics = (
      await prisma.category.create({ data: { name: 'E2E Robotics' } })
    ).id;
    aerospace = (
      await prisma.category.create({ data: { name: 'E2E Aerospace' } })
    ).id;
  });

  afterAll(async () => {
    realm.close();
    await app.close();
  });

  it('serves a template whose headers the upload accepts and whose categories are live', async () => {
    const res = await http()
      .get('/workspace/admin/assessment/import/template')
      .set(manager)
      .expect(200);
    const headers = res.body.columns.map(
      (column: { header: string }) => column.header,
    );
    expect(headers).toEqual(Object.keys(sheetRow('X', 'Y')));
    const category = res.body.columns.find(
      (column: { header: string }) => column.header === 'Category',
    );
    expect(category.values).toEqual(
      expect.arrayContaining(['E2E Aerospace', 'E2E Robotics']),
    );
  });

  it('bulk-uploads sheet rows, reporting bad rows and updating by code', async () => {
    const rows = [
      ...Array.from({ length: 20 }, (_, index) =>
        sheetRow(`E2E-ROB-${index}`, 'e2e robotics'),
      ),
      ...Array.from({ length: 20 }, (_, index) =>
        sheetRow(`E2E-AERO-${index}`, 'E2E Aerospace'),
      ),
      sheetRow('E2E-BAD', 'Cooking'),
    ];
    const first = await http()
      .post('/workspace/admin/assessment/import')
      .set(manager)
      .send({ rows })
      .expect(201);
    expect(first.body).toEqual({
      created: 40,
      updated: 0,
      errors: [
        {
          row: 41,
          message:
            'No category called "Cooking"; add it under Categories first',
        },
      ],
    });

    const again = await http()
      .post('/workspace/admin/assessment/import')
      .set(manager)
      .send({ rows: [sheetRow('E2E-ROB-0', 'E2E Robotics', 'D')] })
      .expect(201);
    expect(again.body).toMatchObject({ created: 0, updated: 1 });
    const updated = await prisma.assessmentQuestion.findUniqueOrThrow({
      where: { code: 'E2E-ROB-0' },
    });
    expect(updated).toMatchObject({
      categoryId: robotics,
      correctOptionId: 'd',
    });
  });

  it('lets admins set the question count, within 10–20', async () => {
    const list = await http()
      .get('/workspace/admin/assessment-settings')
      .set(manager)
      .expect(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({ id: 'default', questionCount: 15 }),
    ]);
    await http()
      .patch('/workspace/admin/assessment-settings/default')
      .set(manager)
      .send({ questionCount: 5 })
      .expect(400);
    await http()
      .patch('/workspace/admin/assessment-settings/default')
      .set(manager)
      .send({ questionCount: 10 })
      .expect(200);
  });

  it('serves a saved random set without answers, grades it, and hides the marks', async () => {
    const first = await served(student, [robotics, aerospace]);
    const questions = first.body as ServedQuestion[];
    expect(questions).toHaveLength(10);
    expect(
      questions.every((question) => !('correctOptionId' in question)),
    ).toBe(true);

    const reload = await served(student, [aerospace, robotics]);
    expect(reload.body.map((q: ServedQuestion) => q.id)).toEqual(
      questions.map((question) => question.id),
    );

    const keys = await prisma.assessmentQuestion.findMany({
      where: { id: { in: questions.map((question) => question.id) } },
      select: { id: true, categoryId: true, correctOptionId: true },
    });
    expect(keys.filter((key) => key.categoryId === robotics)).toHaveLength(5);
    const rightOnes = keys.slice(0, 3).map((key) => key.id);
    const answers = keys.map((key) => ({
      questionId: key.id,
      selectedOptionId: rightOnes.includes(key.id) ? key.correctOptionId : 'a',
    }));

    const saved = await http()
      .put('/onboarding')
      .set(auth(student))
      .send({ interests: [robotics, aerospace], assessmentAnswers: answers })
      .expect(200);
    expect(saved.body).not.toHaveProperty('assessmentScore');
    expect(saved.body.assessmentAnswers[0]).not.toHaveProperty('isCorrect');

    const stored = await prisma.studentOnboarding.findUniqueOrThrow({
      where: { userId: student.id },
    });
    // Some wrong guesses of "a" may be right by chance, so at least the three chosen ones count.
    expect(stored.assessmentScore).toBeGreaterThanOrEqual(3);
    expect(stored.assessmentTotal).toBe(10);

    const record = await http()
      .get(`/workspace/admin/students/${student.id}`)
      .set(await realm.asWorkspace(['students:view']))
      .expect(200);
    expect(record.body.data.assessmentResult).toBe(
      `${stored.assessmentScore} of 10 correct`,
    );

    const changed = await served(student, [robotics]);
    expect(
      (changed.body as ServedQuestion[]).map((question) => question.id),
    ).not.toEqual(questions.map((question) => question.id));
  });
});
