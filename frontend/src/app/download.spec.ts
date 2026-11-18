import { fileName } from './download';

describe('fileName', () => {
  // Spring sends both: an ASCII stand-in and the real name in UTF-8.
  it('takes the UTF-8 name over its ASCII stand-in', () => {
    expect(
      fileName(
        `attachment; filename="Rechnung Maerz.pdf"; filename*=UTF-8''Rechnung%20M%C3%A4rz.pdf`,
      ),
    ).toBe('Rechnung März.pdf');
  });

  it('reads a plain name with an escaped quote in it', () => {
    expect(fileName('attachment; filename="a\\"b.pdf"')).toBe('a"b.pdf');
  });

  it('has none when the header names none', () => {
    expect(fileName('attachment')).toBeNull();
  });
});
