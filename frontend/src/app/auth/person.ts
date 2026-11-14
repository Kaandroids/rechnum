/** Someone the app shows: a user's account or a member. */
interface Person {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * How a person is shown: by name (#159), or by email address for accounts made before names were
 * asked.
 */
export function displayName(person: Person): string {
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ');
  return name || person.email;
}

/** Whether the person has a name, so the email address can be shown beside it as well. */
export function hasName(person: Person): boolean {
  return Boolean(person.firstName || person.lastName);
}

/**
 * The avatar's letters: "AN" for Anna Maria Neumann, "A" for anna@example.com. Whole characters,
 * not UTF-16 halves, e.g. for a name starting with an emoji.
 */
export function avatarLetters(person: Person): string {
  const parts = hasName(person) ? [person.firstName, person.lastName] : [person.email];
  return parts
    .map((part) => Array.from(part ?? '')[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}
