import { fileSize } from './file-size';

describe('fileSize', () => {
  it('reads as people read sizes, in their language', () => {
    expect(fileSize(512, 'en')).toBe('512 B');
    expect(fileSize(182_000, 'en')).toBe('182 KB');
    expect(fileSize(1_240_000, 'en')).toBe('1.2 MB');
    expect(fileSize(1_240_000, 'de')).toBe('1,2 MB');
    expect(fileSize(19_800_000, 'en')).toBe('20 MB');
    expect(fileSize(999_600, 'en')).toBe('1 MB');
    expect(fileSize(999_400, 'en')).toBe('999 KB');
  });
});
