# Invitations

Members with the permission to manage members invite an email address with a role (ADR 0022). The link is valid for 7 days.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: invite
    Open --> Open: invite again or resend<br/>(new link, the old one stops working)
    Open --> Accepted: accept, or register through the link
    Open --> Declined: decline through the link<br/>(whoever sent the link is emailed)
    Open --> Revoked: withdraw
    Open --> Expired: after 7 days
    Expired --> Open: invite again or resend
    Expired --> Revoked: withdraw
    Accepted --> [*]
    Declined --> [*]: after 7 days, or when the address is invited again
    Revoked --> [*]
```

| Step | Who | Endpoint | Audit entry |
|---|---|---|---|
| Invite | Member with `MANAGE_MEMBERS`, only for roles they may grant | `POST /api/organizations/current/invitations` | `invitation.created` or `invitation.renewed` |
| Resend | Same | `POST …/invitations/{id}/resend` | `invitation.resent` |
| Withdraw | Same | `DELETE …/invitations/{id}` | `invitation.revoked` |
| Accept | The signed-in account of the invited address | `POST /api/invitations/accept` | `member.joined` |
| Register | Anyone with the link, if the address has no account; signs the new member in (ADR 0023) | `POST /api/invitations/register` | `member.joined` |
| Decline | Anyone with the link, no account needed; whoever sent the latest link gets an email if still a member | `POST /api/invitations/decline` | `invitation.declined` |

- An expired invitation can no longer be answered, but the inviter still sees it among the open ones: inviting the address again or resending renews it with a new link, and it can be withdrawn.
- A declined invitation stays among the open ones for 7 days, marked as declined and without actions, so whoever looks there sees what became of it (#251). Inviting the address again replaces it, whatever then becomes of the new invitation.
- Inviting an address that is already a member fails; inviting one with an open or expired invitation renews it with the new role.
- Whether the address has an account does not change the answer to the inviter, so inviting cannot find out who has one.
- The link holder reads the invitation before belonging to the organization: the invitation has no `@TenantId`, and row-level security admits it through the link's token (`RowLevelSecurity.asLinkHolder`, ADR 0020).

## What the invitee sees

```mermaid
flowchart TD
    link["Opens /invitations?token=…"] --> preview{"POST /api/invitations/preview"}
    preview -- "unknown, used, withdrawn or expired" --> gone["This link no longer works"]
    preview -- "usable" --> page["Organization, role, what it may do, valid until"]
    page --> account{"Address has an account?"}
    account -- "no, signed out" --> register["Register: name and password"]
    account -- "no, signed in to another" --> switch
    register -- "signed in with the refresh cookie" --> opened["The organization opens"]
    register -- "account created, session not taken up" --> ready["Your account is ready: sign in to open it"]
    register -- "the address got an account meanwhile" --> signin
    register -- "used, withdrawn or expired meanwhile" --> gone
    account -- "yes, signed in to it" --> accept["Accept: the organization opens"]
    account -- "yes, not signed in" --> signin["Sign in, then back to the invitation"]
    account -- "yes, signed in to another" --> switch["Sign out and continue with the right address"]
    accept -- "used, withdrawn or expired meanwhile" --> gone
    accept -- "backend: for another account" --> switch
    accept -- "already a member" --> member["Already a member: go to rechnum"]
    switch --> signin
    signin --> page
    page -- "not signed in to another account" --> decline["Decline: confirm, then 'Invitation declined'"]
    decline -- "used, withdrawn or expired meanwhile" --> gone
```

Accepting while signed in works today; the backend checks once more that the invitation is for the signed-in account. Signing out of another account opens the sign-in, which returns to the invitation, and forgets the recently opened organizations as every sign-out does. A signed-out invitee whose address has an account signs in and comes back to the invitation. Declining needs no account and asks first, since it cannot be undone. A new invitee registers on the page with name and password; the backend signs the new member in, as completing a registration does (ADR 0023), and the organization opens.
