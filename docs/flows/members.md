# Members

Members with the right to manage members (ADR 0022) change the roles of others and remove them; only owners touch the owner role. Every member may leave. The last owner keeps the role and can neither leave nor be removed: the organization always needs one. The page does not offer changing one's own role; the backend would allow it within these rules. All three changes take the organization's lock, check again under it and write an audit entry in the same transaction (ADR 0016).

## Changing a role

```mermaid
sequenceDiagram
    actor A as Owner or admin
    participant F as Frontend
    participant B as Backend
    participant M as Mail

    A->>F: Chooses another role in the member's row and saves it
    opt making someone an owner, or taking it away
        F-->>A: Asks first. Cancelled, the role stays
    end
    F->>B: PUT /api/organizations/current/members/{userId}/role
    alt changed
        B->>B: Audit entry member.role_changed (old and new role)
        opt an owner lost the role through someone else
            B->>M: Notice to the demoted owner
        end
        B-->>F: 200 with the member
        F-->>A: "… is now …", the row takes the new role
    else the last owner (409) or left meanwhile (404)
        B-->>F: Refused
        F->>B: GET /api/organizations/current/members
        F-->>A: The select shows the role as it is, and why
    else no longer allowed (403)
        B-->>F: 403
        F->>B: GET /api/organizations
        F-->>A: The page hides what the user may no longer do
    end
```

Choosing a role only prepares it, and Save applies it: on Windows and Linux the arrow keys choose in a closed select, one role after the other. The roles offered are the ones the user may give: the backend checks both the member's role and the new one (`requireGrantable`), and the frontend offers the same (`Organizations.grantableRoles`).

## Removing a member

```mermaid
sequenceDiagram
    actor A as Owner or admin
    participant F as Frontend
    participant B as Backend
    participant M as Mail
    actor R as Removed member

    A->>F: Remove, confirmed in a dialog
    F->>B: DELETE /api/organizations/current/members/{userId}
    alt removed
        B->>B: Audit entry member.removed
        opt the removed member was an owner
            B->>M: Notice to the removed owner
        end
        B-->>F: 204
        F-->>A: "… no longer has access", the list reloads
    else the last owner (409)
        B-->>F: 409, the member stays
    else left meanwhile (404)
        B-->>F: 404, the list reloads
    else no longer allowed (403)
        B-->>F: 403
        F->>B: GET /api/organizations
        F-->>A: The page hides what the user may no longer do
    end
    R->>B: Next request in the organization
    B-->>R: 403: membership is checked on every request
    Note over R: The removed member's tab goes on without the organization at its next refresh
```

## Leaving an organization

```mermaid
sequenceDiagram
    actor U as User
    participant F as Frontend
    participant B as Backend

    U->>F: Leave, confirmed in a dialog
    F->>B: POST /api/organizations/current/leave
    alt the last owner
        B-->>F: 409, the member stays
    else
        B-->>F: 204, membership removed, audit entry member.left
        F->>B: POST /api/auth/refresh without an organization
        B-->>F: Access token in no organization
        F->>B: GET /api/organizations
        alt another organization is left
            F->>B: POST /api/auth/organization (the one worked in last)
            F-->>U: Its page
        else none
            F-->>U: Set up an organization
        end
    end
```

Leaving drops the organization from the token first, waiting for a refresh still running for it, so the tab does not take it for a lost membership and show that notice. Choosing the next organization is the shell's, as when an organization goes away.
