/** Every bank question has four answers, lettered A–D; stored option ids are the same letters in lower case. */
export const ASSESSMENT_ANSWER_LETTERS = ['A', 'B', 'C', 'D'] as const;

/** How many questions a student answers; admins set it in JOS Workspace within this range. */
export const ASSESSMENT_QUESTION_COUNT = {
  MIN: 10,
  MAX: 20,
  DEFAULT: 15,
} as const;

export const ASSESSMENT_SETTING_ID = 'default';

/** Rows per bulk-upload request; JOS Workspace sends a big sheet in chunks of this size. */
export const QUESTION_IMPORT_MAX_ROWS = 100;

export const QUESTION_CODE_MAX_LENGTH = 40;
export const QUESTION_PROMPT_MAX_LENGTH = 1000;
export const QUESTION_OPTION_MAX_LENGTH = 300;
