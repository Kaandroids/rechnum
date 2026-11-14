import { avatarLetters, displayName, hasName } from './person';

describe('person', () => {
  const anna = { email: 'anna@muster.de', firstName: 'Anna', lastName: 'Neumann' };
  const noName = { email: 'anna@muster.de', firstName: null, lastName: null };

  it('shows a person by name, with the initials of first and last name', () => {
    expect(displayName(anna)).toBe('Anna Neumann');
    expect(hasName(anna)).toBe(true);
    expect(avatarLetters(anna)).toBe('AN');
  });

  it('shows an account from before names by its email address', () => {
    expect(displayName(noName)).toBe('anna@muster.de');
    expect(hasName(noName)).toBe(false);
    expect(avatarLetters(noName)).toBe('A');
  });

  it('shows the one part of a name that is there', () => {
    expect(displayName({ email: 'x@muster.de', lastName: 'Neumann' })).toBe('Neumann');
    expect(hasName({ email: 'x@muster.de', firstName: 'Anna' })).toBe(true);
  });
});
