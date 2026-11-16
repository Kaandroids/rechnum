import {
  maxLengthError,
  patternError,
  required,
  requiredError,
  SchemaPath,
  validate,
} from '@angular/forms/signals';
import { spreadsheetSafe } from './spreadsheet-safe';

/** The longest part of a name, counted as the backend counts it (`PersonName.MAX_LENGTH`). */
const MAX_LENGTH = 100;
// What a name must match: no control characters anywhere.
const NO_CONTROL = /^\P{Cc}*$/u;
// Zero-width spaces and the like: the backend keeps no name made only of them.
const INVISIBLE = /\p{Cf}/gu;

/**
 * Rules for a first or last name being given (#159), as the backend's `PersonNamePart` judges it:
 * trimmed, at most 100 characters, without control characters. The forms ask for both parts; the
 * API leaves them optional only for accounts made before names were asked.
 */
export function nameRules(part: SchemaPath<string>, missing: string) {
  // Marks the input as required for assistive technology; it takes only spaces as filled in.
  required(part, { message: missing });
  validate(part, ({ value }) => {
    const name = value().trim();
    if (!name.replace(INVISIBLE, '')) {
      return requiredError({ message: missing });
    }
    // Characters as the backend counts them: an emoji is one, not two UTF-16 units.
    if (Array.from(name).length > MAX_LENGTH) {
      return maxLengthError(MAX_LENGTH, {
        message: $localize`Use at most ${MAX_LENGTH}:max: characters.`,
      });
    }
    // Line breaks and the like, which a name never holds; mostly pasted by accident.
    if (!NO_CONTROL.test(name)) {
      return patternError(NO_CONTROL, {
        message: $localize`Use only letters, spaces and punctuation.`,
      });
    }
    return null;
  });
  spreadsheetSafe(part);
}
