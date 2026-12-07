import { ASSESSMENT_ANSWER_LETTERS } from './assessment.constants';
import { optionHeader, QUESTION_SHEET_HEADERS } from './parse-question-row';

/** One column of a bulk-upload template: its header, how to fill it, and the only values it takes (if limited). */
export type ImportTemplateColumn = {
  header: string;
  rule: string;
  values?: string[];
};

export type ImportTemplate = {
  fileName: string;
  columns: ImportTemplateColumn[];
};

const TEMPLATE_FILE_NAME = 'assessment-questions-template.xlsx';

/** The question sheet's columns, with today's category names, so the template matches what Workspace has now. */
export const buildQuestionImportTemplate = (
  categoryNames: string[],
): ImportTemplate => ({
  fileName: TEMPLATE_FILE_NAME,
  columns: [
    {
      header: QUESTION_SHEET_HEADERS.CODE,
      rule: 'A unique id such as ROB-135. Uploading a code that already exists updates that question.',
    },
    {
      header: QUESTION_SHEET_HEADERS.CATEGORY,
      rule: 'A category name exactly as listed (capitals don’t matter). Students who pick that category get the question.',
      values: categoryNames,
    },
    { header: QUESTION_SHEET_HEADERS.QUESTION, rule: 'The question text.' },
    ...ASSESSMENT_ANSWER_LETTERS.map((letter) => ({
      header: optionHeader(letter),
      rule: `Answer ${letter}. All four answers are required and must differ.`,
    })),
    {
      header: QUESTION_SHEET_HEADERS.CORRECT,
      rule: 'The letter of the right answer.',
      values: [...ASSESSMENT_ANSWER_LETTERS],
    },
    {
      header: QUESTION_SHEET_HEADERS.ACTIVE,
      rule: 'TRUE puts the question in the random pool; FALSE keeps it out. Blank means TRUE.',
      values: ['TRUE', 'FALSE'],
    },
  ],
});
