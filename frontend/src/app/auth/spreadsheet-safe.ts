import { patternError, SchemaPath, validate } from '@angular/forms/signals';

// As the backend's `SpreadsheetSafe` judges it: spaces before it do not hide a formula, while tab
// and carriage return are no spaces here but starts of one.
const FORMULA_START = /^\p{Zs}*[=+\-@\t\r]/u;

/**
 * Refuses what a spreadsheet would run as a formula (#245). The audit log export keeps values as
 * they are, so that their checksums still match (ADR 0028); such values are refused where they are
 * entered instead.
 */
export function spreadsheetSafe(path: SchemaPath<string>) {
  validate(path, ({ value }) =>
    FORMULA_START.test(value())
      ? patternError(FORMULA_START, { message: $localize`Must not begin with =, +, - or @.` })
      : null,
  );
}
