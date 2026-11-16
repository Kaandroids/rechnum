import { email, maxLength, required, SchemaPath } from '@angular/forms/signals';
import { spreadsheetSafe } from './spreadsheet-safe';

/**
 * Rules for an email address; the maximum is the backend's (RFC 5321 path limit). The message for
 * an empty field names whose address it is, such as the user's own or the person to invite.
 */
export function emailRules(
  address: SchemaPath<string>,
  missing = $localize`Enter your email address.`,
) {
  required(address, { message: missing });
  email(address, { message: $localize`Enter a valid email address.` });
  maxLength(address, 254, { message: $localize`This email address is too long.` });
  spreadsheetSafe(address);
}
