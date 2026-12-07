import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ASSESSMENT_QUESTION_COUNT,
  QUESTION_CODE_MAX_LENGTH,
  QUESTION_IMPORT_MAX_ROWS,
} from '../assessment.constants';

const MAX_INTEREST_QUERY = 10;
const INTEREST_MAX_LENGTH = 60;
const ANSWER_ID_MAX_LENGTH = 64;

// "?interests=<id>,<id>" arrives as one string.
const toList = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : value;

export class AssessmentQuestionsQueryDto {
  @ApiPropertyOptional({
    description:
      'Comma-separated ids of the categories the student picked as interests',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(MAX_INTEREST_QUERY)
  @IsString({ each: true })
  @MaxLength(INTEREST_MAX_LENGTH, { each: true })
  interests: string[] = [];
}

export class AssessmentAnswerDto {
  @ApiProperty()
  @IsString()
  @MaxLength(ANSWER_ID_MAX_LENGTH)
  questionId: string;

  @ApiProperty({ example: 'c' })
  @IsString()
  @MaxLength(ANSWER_ID_MAX_LENGTH)
  selectedOptionId: string;
}

export class ImportAssessmentQuestionsDto {
  @ApiProperty({
    description:
      'Sheet rows keyed by header: Code, Category, Question, Option A–D, Correct answer, Active',
    type: [Object],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(QUESTION_IMPORT_MAX_ROWS, {
    message: `Send at most ${QUESTION_IMPORT_MAX_ROWS} rows at a time`,
  })
  @IsObject({ each: true })
  rows: Record<string, unknown>[];
}

export class UpdateAssessmentSettingDto {
  @ApiProperty({
    minimum: ASSESSMENT_QUESTION_COUNT.MIN,
    maximum: ASSESSMENT_QUESTION_COUNT.MAX,
  })
  @IsInt()
  @Min(ASSESSMENT_QUESTION_COUNT.MIN, {
    message: `Students answer at least ${ASSESSMENT_QUESTION_COUNT.MIN} questions`,
  })
  @Max(ASSESSMENT_QUESTION_COUNT.MAX, {
    message: `Students answer at most ${ASSESSMENT_QUESTION_COUNT.MAX} questions`,
  })
  questionCount: number;
}

export class AssessmentOptionDto {
  @ApiProperty({ example: 'a' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ example: '39' })
  @IsString()
  @IsNotEmpty()
  label: string;
}

export class CreateAssessmentQuestionDto {
  @ApiProperty({ example: 'ROB-01' })
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, {
    message: 'Code can only use letters, numbers, - and _',
  })
  @MaxLength(QUESTION_CODE_MAX_LENGTH)
  code: string;

  @ApiProperty({ description: 'The category whose students get this question' })
  @IsUUID()
  categoryId: string;

  @ApiPropertyOptional({ description: 'Defaults to the category name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  subject?: string;

  @ApiProperty({ example: 'What is 12 + 27?' })
  @IsString()
  @IsNotEmpty()
  prompt: string;

  @ApiProperty({ type: [AssessmentOptionDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => AssessmentOptionDto)
  options: AssessmentOptionDto[];

  @ApiProperty({ example: 'c', description: 'The id of the right option' })
  @IsString()
  @IsNotEmpty()
  correctOptionId: string;

  @ApiPropertyOptional({
    description: 'Position in the quiz; appended last when omitted',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateAssessmentQuestionDto extends PartialType(
  CreateAssessmentQuestionDto,
) {}
