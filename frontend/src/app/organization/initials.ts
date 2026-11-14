/** "Müller Bau GmbH" is MB: the first letters of the first two words, skipping numbers. */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((word) => /^\p{L}/u.test(word));
  const letters = words.slice(0, 2).map(firstCharacter).join('');
  return (letters || firstCharacter(name.trim())).toLocaleUpperCase();
}

// Whole characters, not UTF-16 halves, e.g. for a name starting with an emoji.
function firstCharacter(text: string): string {
  return Array.from(text)[0] ?? '';
}
