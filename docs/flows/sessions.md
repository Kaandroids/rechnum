# Sessions

An access token of 15 minutes in the frontend's memory and a refresh token in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie for `/api/auth/refresh` only (ADR 0006). A session lasts at most 30 days and ends after 14 days without use (ADR 0010).

## Sign-in and the first organization

```mermaid
sequenceDiagram
    actor U as User
    participant F as Frontend
    participant B as Backend
    participant R as Redis

    U->>F: Email and password
    F->>B: POST /api/auth/login
    B->>R: Rate limit per IP
    Note over B: Argon2 check, also for unknown addresses (same timing)
    B-->>F: Access token without organization + refresh cookie
    F->>B: GET /api/organizations
    alt no organization yet
        F-->>U: Set up an organization
    else one or more
        F->>B: POST /api/auth/organization
        B-->>F: Access token for that organization (membership checked)
        F-->>U: The organization's overview
    end
```

The organization is chosen per tab and kept in the tab's `sessionStorage`, so tabs can work in different organizations (ADR 0019).

## Refresh

```mermaid
sequenceDiagram
    participant F as Frontend
    participant B as Backend
    participant R as Redis

    Note over F: A minute before the access token expires, on a 401, and on a page load if this browser had a session
    F->>B: POST /api/auth/refresh with cookie, Origin and the tab's organization
    break Origin is not the frontend's (ADR 0009)
        B-->>F: 403 before the cookie is read
    end
    B->>R: Rate limit per IP
    alt token unused, session active, still a member
        B-->>F: New access token + new refresh cookie (rotation)
        opt started by a 401, and the new token for the same account (and organization)
            F->>B: The rejected call once more, with the new token
        end
    else token used within 30 s (another tab)
        B-->>F: 401, session kept (ADR 0011)
    else token used earlier (copied)
        B->>R: Session revoked
        B-->>F: 401
    else token expired or session ended (idle 14 days, 30 days, sign-out, password reset)
        B-->>F: 401: the frontend ends the session and opens the sign-in
    else no longer a member of the organization
        B-->>F: 403, cookie still valid: the frontend goes on without an organization
    end
```

A call rejected with `401` is sent once more with the new token, but only when that token is for the same account and, for calls under `/organizations/current/`, the same organization as the token it was sent with. The token, not the URL, names who acts and in which organization: retried as another account signed in meanwhile, the call would act as that person; after a switch, an upload started in one organization would land in another's inbox. Otherwise the call fails with its `401`.

Tabs refresh one after another (Web Locks), so they do not use the same token at once. A rejected origin and a lost membership both answer `403`; the frontend cannot tell them apart yet and takes it for a lost membership (#39). Without the hint that this browser had a session, a page load sends no refresh, which would only fail and count against the limit (ADR 0013).

## Sign-out and revocation

```mermaid
sequenceDiagram
    participant F as Frontend
    participant B as Backend
    participant R as Redis

    F->>B: POST /api/auth/logout with the access token
    B->>R: Session on the revocation list
    B-->>F: 204, refresh cookie cleared
    Note over B,R: Every authenticated request checks the list, so access tokens of the session stop working at once (ADR 0012)
```

A password reset ends all sessions of the account the same way.
