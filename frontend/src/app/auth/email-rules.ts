import { email, maxLength, required, SchemaPath } from '@angular/forms/signals';

/** Rules for an email address; the maximum is the backend's (RFC 5321 path limit). */
export function emailRules(address: SchemaPath<string>) {
  required(address, { message: $localize`Enter your email address.` });
  email(address, { message: $localize`Enter a valid email address.` });
  maxLength(address, 254, { message: $localize`This email address is too long.` });
}
