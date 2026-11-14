# Password reset

```mermaid
sequenceDiagram
    actor U as User
    participant F as Frontend
    participant B as Backend
    participant M as Mail

    U->>F: Forgot password, email address
    F->>B: POST /api/auth/request-password-reset
    opt the address has an account
        B->>M: Link to /reset-password, valid 30 min, older links stop working
    end
    B-->>F: Same answer either way (no account enumeration)

    U->>F: Opens the link, new password
    F->>B: POST /api/auth/reset-password
    Note over B: Password changed, all sessions of the account ended
    B->>M: Notice to the owner that the password was changed
    B-->>F: 204
    opt this browser is signed in
        F->>B: POST /api/auth/logout
        Note over F,B: Rejected for the reset account, whose session already ended. Ends the session of another account.
    end
    F-->>U: Sign in with the new password
```

- The reset does not sign the user in: the link alone must not open an existing account and its data. A registration link creates an empty one, which is why completing a registration may (ADR 0023).
- The notice tells the owner if someone else used a stolen reset link.
- Rate limits per IP and per address (ADR 0013).
