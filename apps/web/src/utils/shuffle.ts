/** A copy of the list in a random order (Fisher-Yates: every order is equally likely). */
export function shuffle<T>(list: readonly T[]): T[] {
  const result = [...list];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }

  return result;
}
