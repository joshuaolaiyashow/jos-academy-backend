import {
  ASSESSMENT_ANSWER_LETTERS,
  QUESTION_CODE_MAX_LENGTH,
  QUESTION_OPTION_MAX_LENGTH,
  QUESTION_PROMPT_MAX_LENGTH,
} from './assessment.constants';

export type ImportedQuestion = {
  code: string;
  categoryId: string;
  subject: string;
  prompt: string;
  options: { id: string; label: string }[];
  correctOptionId: string;
  isActive: boolean;
};

export type ParsedQuestionRow =
  { question: ImportedQuestion } | { errors: string[] };

// The template's column headers; uploaded sheets are matched case- and space-insensitively.
export const QUESTION_SHEET_HEADERS = {
  CODE: 'Code',
  CATEGORY: 'Category',
  QUESTION: 'Question',
  CORRECT: 'Correct answer',
  ACTIVE: 'Active',
} as const;
export const optionHeader = (letter: string): string => `Option ${letter}`;

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;
const TRUE_WORDS = ['true', 'yes', '1', ''];
const FALSE_WORDS = ['false', 'no', '0'];

const normaliseHeader = (header: string): string =>
  header.trim().toLowerCase().replace(/\s+/g, ' ');

const readCells = (row: Record<string, unknown>): Map<string, string> =>
  new Map(
    Object.entries(row).map(([header, value]) => [
      normaliseHeader(header),
      // Spreadsheet cells arrive as text, numbers or booleans; anything else counts as empty.
      ['string', 'number', 'boolean'].includes(typeof value)
        ? String(value as string | number | boolean).trim()
        : '',
    ]),
  );

export type CategoryRef = { id: string; name: string };

/** Lower-cased category name → category, so the sheet can name categories the admin created in Workspace. */
export const categoriesByName = (
  categories: readonly CategoryRef[],
): Map<string, CategoryRef> =>
  new Map(
    categories.map((category) => [
      category.name.trim().toLowerCase(),
      category,
    ]),
  );

/** Checks one uploaded sheet row and turns it into a question, or lists everything wrong with it. */
export const parseQuestionRow = (
  row: Record<string, unknown>,
  categories: Map<string, CategoryRef>,
): ParsedQuestionRow => {
  const cells = readCells(row);
  const cell = (header: string): string =>
    cells.get(normaliseHeader(header)) ?? '';
  const errors: string[] = [];

  const code = cell(QUESTION_SHEET_HEADERS.CODE).toUpperCase();
  if (!code) errors.push('Code is empty');
  else if (code.length > QUESTION_CODE_MAX_LENGTH || !CODE_PATTERN.test(code))
    errors.push(`Code "${code}" can only use letters, numbers, - and _`);

  const categoryName = cell(QUESTION_SHEET_HEADERS.CATEGORY);
  const category = categories.get(categoryName.toLowerCase());
  if (!categoryName) errors.push('Category is empty');
  else if (!category)
    errors.push(
      `No category called "${categoryName}"; add it under Categories first`,
    );

  const prompt = cell(QUESTION_SHEET_HEADERS.QUESTION);
  if (!prompt) errors.push('Question is empty');
  else if (prompt.length > QUESTION_PROMPT_MAX_LENGTH)
    errors.push(
      `Question is longer than ${QUESTION_PROMPT_MAX_LENGTH} characters`,
    );

  const options = ASSESSMENT_ANSWER_LETTERS.map((letter) => ({
    id: letter.toLowerCase(),
    label: cell(optionHeader(letter)),
  }));
  options
    .filter((option) => !option.label)
    .forEach((option) =>
      errors.push(`Option ${option.id.toUpperCase()} is empty`),
    );
  if (
    options.some((option) => option.label.length > QUESTION_OPTION_MAX_LENGTH)
  )
    errors.push(
      `Options can be at most ${QUESTION_OPTION_MAX_LENGTH} characters`,
    );
  const labels = options
    .map((option) => option.label.toLowerCase())
    .filter(Boolean);
  if (new Set(labels).size !== labels.length)
    errors.push('Two options have the same text');

  const correct = cell(QUESTION_SHEET_HEADERS.CORRECT).toUpperCase();
  if (!(ASSESSMENT_ANSWER_LETTERS as readonly string[]).includes(correct))
    errors.push('Correct answer must be A, B, C or D');

  const active = cell(QUESTION_SHEET_HEADERS.ACTIVE).toLowerCase();
  if (![...TRUE_WORDS, ...FALSE_WORDS].includes(active))
    errors.push('Active must be TRUE or FALSE');

  if (errors.length > 0 || !category) return { errors };
  return {
    question: {
      code,
      categoryId: category.id,
      subject: category.name.trim(),
      prompt,
      options,
      correctOptionId: correct.toLowerCase(),
      isActive: TRUE_WORDS.includes(active),
    },
  };
};
