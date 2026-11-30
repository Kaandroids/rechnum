# Registration

Email first (ADR 0008): the account is created only once the owner of the address has followed the emailed link, and completing it signs the user in (ADR 0023).

```mermaid
sequenceDiagram
    actor U as User
    participant F as Frontend
    participant B as Backend
    participant M as Mail

    U->>F: Sign up with an email address
    F->>B: POST /api/auth/register
    alt address has no account
        B->>M: Link to /complete-registration, valid 24 h, older links stop working
    else address has an account
        B->>M: Notice to the owner instead of a link
    end
    B-->>F: 202 either way (no account enumeration)

    U->>F: Opens the link
    F->>B: POST /api/auth/registration-preview
    B-->>F: The address the account is for
    F-->>U: "For anna@example.com. If this is not your address, do not continue."

    U->>F: First name, last name, password
    opt this browser is signed in to another account
        F->>B: POST /api/auth/logout (that account's session ends)
    end
    F->>B: POST /api/auth/complete-registration
    Note over B: One transaction: account, links used up, session started
    B-->>F: 204 with the refresh cookie
    F->>B: POST /api/auth/refresh
    B-->>F: Access token
    F-->>U: Set up an organization, then its overview
```

- Setting up the organization afterwards gives what the analysis needs of it in one request: [the settings flow](settings.md#setting-up-an-organization).
- A used, expired or unknown link answers `400`; the page says the link no longer works.
- If the session cannot be taken up, the page offers to sign in instead; the account exists all the same.
- Rate limits per IP (and per address for `register`) keep the endpoints from flooding mailboxes or guessing tokens (ADR 0013).
- Why the address is shown first: someone could send their own link to another person, who would then work in an account whose mailbox they do not control (ADR 0023).
