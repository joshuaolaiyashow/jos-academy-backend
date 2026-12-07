type PoolQuestion = { id: string; categoryId: string | null };

const shuffled = <T>(items: readonly T[], random: () => number): T[] => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(random() * (index + 1));
    [copy[index], copy[swapWith]] = [copy[swapWith], copy[index]];
  }
  return copy;
};

const groupIdsByCategory = (
  pool: readonly PoolQuestion[],
): Map<string, string[]> =>
  pool.reduce((groups, question) => {
    if (!question.categoryId) return groups;
    return groups.set(question.categoryId, [
      ...(groups.get(question.categoryId) ?? []),
      question.id,
    ]);
  }, new Map<string, string[]>());

/**
 * A fresh random set of `count` question ids, split as evenly as possible across the categories the student
 * picked as interests (a random one takes any remainder) and shuffled. Categories without questions are
 * ignored; when none has any, every category's questions are drawn from. A category short of its share is
 * topped up from the others drawn.
 */
export const pickAssessmentQuestionIds = (
  pool: readonly PoolQuestion[],
  interests: readonly string[],
  count: number,
  random: () => number = Math.random,
): string[] => {
  const byInterest = groupIdsByCategory(pool);
  const matching = [...new Set(interests)].filter((interest) =>
    byInterest.has(interest),
  );
  const drawFrom = shuffled(
    matching.length > 0 ? matching : [...byInterest.keys()],
    random,
  );
  if (drawFrom.length === 0) return [];

  const share = Math.floor(count / drawFrom.length);
  const remainder = count % drawFrom.length;
  const decks = drawFrom.map((interest) =>
    shuffled(byInterest.get(interest) ?? [], random),
  );
  const picked = decks.flatMap((deck, index) =>
    deck.slice(0, share + (index < remainder ? 1 : 0)),
  );
  const pickedIds = new Set(picked);
  const spare = shuffled(
    decks.flat().filter((id) => !pickedIds.has(id)),
    random,
  );
  return shuffled(
    [...picked, ...spare.slice(0, count - picked.length)],
    random,
  );
};
