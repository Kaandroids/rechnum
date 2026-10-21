import { maxLength, minLength, required, SchemaPath } from '@angular/forms/signals';

/**
 * Rules for a password being chosen. They follow NIST SP 800-63B (ADR 0006): length only, no
 * composition rules. The limits must match the backend's `NewPassword` constraint.
 */
export function newPasswordRules(password: SchemaPath<string>) {
  required(password, { message: $localize`Choose a password.` });
  minLength(password, 12, { message: $localize`Use at least 12 characters.` });
  maxLength(password, 128, { message: $localize`Use at most 128 characters.` });
}
