import { initials } from './initials';

describe('initials', () => {
  it('shortens names to two initials, skipping numbers and small words', () => {
    expect(initials('Müller Bau GmbH')).toBe('MB');
    expect(initials('1. FC Köln e. V.')).toBe('FK');
    expect(initials('rechnum')).toBe('R');
    expect(initials('42')).toBe('4');
    expect(initials('🚀')).toBe('🚀');
  });
});
