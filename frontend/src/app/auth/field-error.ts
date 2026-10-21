import { FieldState } from '@angular/forms/signals';

/** The message to show under a field: only after the user has left it, so typing is not interrupted. */
export function fieldError(field: FieldState<string>): string | null {
  return field.touched() ? (field.errors()[0]?.message ?? null) : null;
}
