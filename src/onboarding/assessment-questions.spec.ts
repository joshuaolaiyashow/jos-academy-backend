import { categoriesByName, parseQuestionRow } from './parse-question-row';
import { pickAssessmentQuestionIds } from './pick-assessment-questions';

const bank = (categoryId: string, size: number) =>
  Array.from({ length: size }, (_, index) => ({
    id: `${categoryId}-${index}`,
    categoryId,
  }));
const pool = [
  ...bank('robotics', 30),
  ...bank('ai-ml-automation', 30),
  ...bank('aerospace-engineering', 30),
  { id: 'legacy', categoryId: null },
];
const interestOf = (id: string): string => id.slice(0, id.lastIndexOf('-'));

describe('pickAssessmentQuestionIds', () => {
  it('draws only from the chosen interest', () => {
    const ids = pickAssessmentQuestionIds(pool, ['robotics'], 15);
    expect(ids).toHaveLength(15);
    expect(new Set(ids).size).toBe(15);
    expect(ids.every((id) => interestOf(id) === 'robotics')).toBe(true);
  });

  it('splits evenly across chosen interests, the remainder going to one', () => {
    const ids = pickAssessmentQuestionIds(
      pool,
      ['robotics', 'aerospace-engineering'],
      15,
    );
    const robotics = ids.filter((id) => interestOf(id) === 'robotics').length;
    expect(ids).toHaveLength(15);
    expect([7, 8]).toContain(robotics);
  });

  it('falls back to every bank when no chosen interest has one, and never serves untagged questions', () => {
    const ids = pickAssessmentQuestionIds(pool, ['cybersecurity'], 15);
    expect(ids).toHaveLength(15);
    expect(ids).not.toContain('legacy');
    expect(new Set(ids.map(interestOf)).size).toBe(3);
  });

  it('tops up a short bank from the other chosen interests', () => {
    const shortPool = [
      ...bank('robotics', 2),
      ...bank('aerospace-engineering', 30),
    ];
    const ids = pickAssessmentQuestionIds(
      shortPool,
      ['robotics', 'aerospace-engineering'],
      10,
    );
    expect(ids).toHaveLength(10);
    expect(ids.filter((id) => interestOf(id) === 'robotics')).toHaveLength(2);
  });

  it('gives back-to-back students different sets', () => {
    const first = pickAssessmentQuestionIds(pool, ['robotics'], 15);
    const second = pickAssessmentQuestionIds(pool, ['robotics'], 15);
    expect(first).not.toEqual(second);
  });
});

describe('parseQuestionRow', () => {
  const categories = categoriesByName([
    { id: 'cat-robotics', name: 'Robotics ' },
  ]);
  const row = {
    Code: 'rob-01',
    Category: 'robotics',
    Question: 'Which simple machine is a ramp?',
    'Option A': 'Lever',
    'Option B': 'Pulley',
    'Option C': 'Wheel and axle',
    'Option D': 'Inclined plane',
    'Correct answer': 'd',
    Active: true,
  };

  it('reads a template row, matching headers loosely', () => {
    expect(parseQuestionRow(row, categories)).toEqual({
      question: {
        code: 'ROB-01',
        categoryId: 'cat-robotics',
        subject: 'Robotics',
        prompt: 'Which simple machine is a ramp?',
        options: [
          { id: 'a', label: 'Lever' },
          { id: 'b', label: 'Pulley' },
          { id: 'c', label: 'Wheel and axle' },
          { id: 'd', label: 'Inclined plane' },
        ],
        correctOptionId: 'd',
        isActive: true,
      },
    });
  });

  it('treats a blank Active cell as active and FALSE as inactive', () => {
    const blank = parseQuestionRow({ ...row, Active: '' }, categories);
    const off = parseQuestionRow({ ...row, Active: 'FALSE' }, categories);
    expect('question' in blank && blank.question.isActive).toBe(true);
    expect('question' in off && off.question.isActive).toBe(false);
  });

  it('lists every problem in a bad row', () => {
    const parsed = parseQuestionRow(
      {
        ...row,
        Code: '',
        Category: 'Cooking',
        'Option B': 'Lever',
        'Option C': '',
        'Correct answer': 'E',
      },
      categories,
    );
    expect(parsed).toEqual({
      errors: [
        'Code is empty',
        'No category called "Cooking"; add it under Categories first',
        'Option C is empty',
        'Two options have the same text',
        'Correct answer must be A, B, C or D',
      ],
    });
  });
});
