export function recentChoices<T extends { id: string }>(choices: readonly T[], recentIds: readonly string[]): T[] {
  const rank = new Map(recentIds.map((id, index) => [id, index]));
  return choices.map((choice, index) => ({ choice, index })).sort((a, b) => {
    const recentA = rank.get(a.choice.id) ?? Number.MAX_SAFE_INTEGER;
    const recentB = rank.get(b.choice.id) ?? Number.MAX_SAFE_INTEGER;
    return recentA - recentB || a.index - b.index;
  }).map(({ choice }) => choice);
}
