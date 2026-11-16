import { patternError, SchemaPath, validate } from '@angular/forms/signals';

const FORMULA_START = /^[=+\-@]/;

/**
 * Refuses what a spreadsheet would run as a formula (#245), where a value that is stored is entered.
 * The audit log export keeps values as they are, so that their checksums still match (ADR 0028);
 * such values are refused here instead.
 */
export function spreadsheetSafe(path: SchemaPath<string>) {
  validate(path, ({ value }) =>
    FORMULA_START.test(asStored(value()))
      ? patternError(FORMULA_START, {
          // In words: screen readers often skip a lone minus or plus.
          message: $localize`Must not begin with an equals sign (=), plus (+), minus (-) or at sign (@), also after spaces.`,
        })
      : null,
  );
}

/**
 * The value without the whitespace in front that the backend strips before storing it (Java's
 * `Character.isWhitespace`, line breaks and tabs included), and without spaces it keeps, such as a
 * no-break space: what follows is the value's start, as the backend's `SpreadsheetSafe` judges it.
 */
function asStored(value: string): string {
  let start = 0;
  while (start < value.length && skipped(value.charCodeAt(start))) {
    start++;
  }
  return value.slice(start);
}

function skipped(code: number): boolean {
  // U+001C to U+001F are separators that Java strips and JavaScript's \s does not cover.
  return /\s/.test(String.fromCharCode(code)) || (code >= 0x1c && code <= 0x1f);
}
