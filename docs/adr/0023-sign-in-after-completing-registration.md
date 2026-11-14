# 0023. Sign in after completing the registration

- Status: Accepted
- Date: 2026-11-14

## Context

With email-first registration (ADR 0008) the user follows the emailed link, chooses a password and then had to sign in with that password on the next page. The password was chosen seconds before, so asking for it again added a step without adding security (#219).

A password reset deliberately does not sign the user in: the reset link alone must not be enough to start a session for an existing account, because a leaked or stolen link would then open someone's data. A registration link creates a new, empty account, so the same reasoning does not hold.

Signing in on completion adds one risk: whoever opens the link is trusted to own the mailbox. An attacker can register their own address and send the link to a victim ("set up your rechnum account"). The victim chooses a password, is signed in and works in an account whose mailbox, and therefore whose password reset, the attacker controls (account fixation).

## Decision

- Completing a registration creates the account and starts a session in the same transaction, and sets the refresh cookie as a login does. The response stays `204` without a body; the client gets its access token with a refresh, as on every page load. This keeps the API compatible with clients already open (ADR 0002).
- Before the password is chosen, the completion page shows the address the account is created for (`POST /api/auth/registration-preview`). The account menu shows the signed-in address as well.
- A password reset still does not start a session.

## Consequences

- A new user goes from the emailed link straight to setting up an organization.
- A victim of a forwarded link sees an address that is not theirs before choosing a password. This relies on the user reading it; it does not make the attack impossible, but it is the same signal an invitation page gives.
- Completing a registration on a browser that is signed in to another account replaces that browser's session, as signing in does.
- Registering from an invitation (#185) follows the same rule.
