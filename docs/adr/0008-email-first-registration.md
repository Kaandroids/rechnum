# 0008. Email-first registration

- Status: Accepted (sign-in on completion and the risk of a forwarded link added by [0023](0023-sign-in-after-completing-registration.md))
- Date: 2026-10-19

## Context

ADR 0006 planned registration with email and password, followed by email verification. In that flow an account row exists, with a password, before anyone has proven they own the address. This allows account pre-hijacking:

1. An attacker registers the victim's email with a password of their choosing.
2. The victim later registers, receives a verification link and clicks it.
3. The account is verified, but the password the attacker chose still works.

Updating the password on a second registration does not help, because the attacker can simply register again after the victim. Binding each verification link to the password of its own registration attempt closes the gap, but makes a "resend link" by email unsafe, since it is unclear which password the resent link would activate.

## Decision

- Registration asks only for the email address and sends a link.
- The password is chosen on the page the link opens. The user account is created at that moment, so a user row always belongs to a verified address.
- If the address already has an account, the owner gets a notice instead of a link. The API answers the same in both cases (no account enumeration).
- Registering again is the resend: it sends a new link and invalidates the previous ones.
- Link rules from ADR 0006 still apply: single-use, stored as a hash, valid 24 hours.

This replaces the "password at sign-up plus email verification" part of ADR 0006; the rest of ADR 0006 is unchanged.

## Consequences

- Only the owner of the mailbox can set the first password, so pre-hijacking is not possible.
- Login needs no "unverified" state.
- No user data is kept for addresses that never confirm (GDPR data minimization); only expired registration links have to be cleaned up (#30).
- The sign-up takes one more page: email first, password after following the link.
