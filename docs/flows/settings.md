# Settings

What holds for an organization, on one page (`/settings`): the thresholds the analysis judges invoices by (#386), the tax ids and whether it is a small business (#442, #514), the lines of business (#445) and the sites (#442). The chart of accounts in use is shown and chosen on the charts page (`/charts`, through `PUT /settings/chart`; see [Charts of accounts](#charts-of-accounts)). Every member reads them (`VIEW_ORGANIZATION`); owners and admins change them (`UPDATE_ORGANIZATION`). The page loads them together and shows all of them or says it could not; each section saves on its own. One section is open at a time: before unsaved changes of a topic are lost, on opening another topic, on Cancel and on leaving the page, the page asks whether to discard them. Every change writes an audit entry in its transaction (ADR 0016); the same values again are no change and write nothing.

| Section | Endpoints under `/api/organizations/current/settings` | Audit entries |
|---------|--------------------------------------------------------|---------------|
| Thresholds | `GET /thresholds`, `PUT /thresholds` | `analysis.thresholds_changed` (both values before and after) |
| Tax ids | `GET /tax-ids`, `PUT /tax-ids` (a German VAT id with its check digit, a tax number with the digits of a German one; blank is none; and `smallBusiness`, whether it is a small business under § 19 UStG, false until set and kept as it is when a `PUT` leaves it out, #514) | `organization.tax_ids_changed` |
| Chart of accounts in use (shown and chosen on the charts page) | `GET /chart`, `PUT /chart` (a standard, SKR 03 only until rechnum has a standard SKR 04, or one of the organization's copies; SKR 03 until another is chosen; ADR 0055, 0058) | `organization.chart_changed` |
| Lines of business | `GET /lines-of-business`, `PUT /lines-of-business` (from rechnum's list by code or in own words of up to 80 characters, each once whatever the case, at most 30; with any, one is the main: the one named, else the first; at least one stays: none is refused (`400`) unless there were none before, ADR 0065, #525) | `organization.lines_of_business_changed` |
| Sites | `GET /sites`, `POST /sites`, `PUT /sites/{id}`, `POST /sites/{id}/head-office`, `DELETE /sites/{id}` | `organization.site_added`, `site_changed`, `site_removed`, `head_office_changed` |

A change of the thresholds counts for invoices analysed afterwards: each run records the thresholds it was judged by. Whether the organization is a small business counts for account assignments that start afterwards and for booking keys judged afterwards; an invoice assigned before keeps its keys: a changed setting assigns nothing again by itself, but counts once the invoice changes, and a person can assign its accounts again from its menu (`POST …/documents/{id}/analysis/assign-accounts`, ADR 0067, #538).

The audit entry of a change of the tax ids, the chart, the lines of business or the sites names only the fields that changed; what they said before and after goes in the change log `organization_setting_changes`, which goes with the organization (ADR 0051): a sole trader's head office can be their home. The thresholds keep their two percentages in the entry.

## The head office

While an organization has any site, exactly one is its head office; with none, there is none. The head office stays: it is not removed, another site is made the head office first (ADR 0065, #525). Every change of the sites takes the organization's lock, so two at once each see what the other left, and answers with all sites as they now are, the head office first.

```mermaid
sequenceDiagram
    actor A as Owner or admin
    participant F as Frontend
    participant B as Backend

    A->>F: Adds the first site
    F->>B: POST /sites
    B->>B: It is the head office. Change log, audit entry organization.site_added (fields only)
    B-->>F: 200 with all sites

    A->>F: Makes another site the head office
    F->>B: POST /sites/{id}/head-office
    B->>B: The old one is a site like the others. Change log for both, audit entry organization.head_office_changed
    B-->>F: 200 with all sites, the new head office first
    F-->>A: "… ist jetzt der Hauptsitz."

    A->>F: Removes a site other than the head office
    F->>B: DELETE /sites/{id}
    alt it is the head office (made it meanwhile)
        B-->>F: 409, it stays
        F-->>A: "Der Hauptsitz bleibt: …"
    else
        B->>B: Change log, audit entry organization.site_removed
        B-->>F: 200 with all sites
        F-->>A: "… ist entfernt."
    end
```

- A site removed meanwhile answers 404; the page then shows the sites as they are now.
- Later the tax ids and sites tell whether an invoice is addressed to the organization (#443).

## Charts of accounts

rechnum's standards are used as they are and never changed; an organization copies a standard, or one of its copies, into copies with names of their own and adapts those (ADR 0055, #456). A copy keeps only what differs from its standard (changed accounts, own accounts, accounts not used); every other account is the standard's and follows a new version of it. Every member reads the charts on the page "Kontenrahmen" (`/charts`, #457); owners and admins copy, rename and delete copies and change their accounts, under `/api/organizations/current/charts`. The charts page also shows the chart in use, and owners and admins choose it there (`PUT /api/organizations/current/settings/chart`):

| What | Endpoints | Audit entries |
|------|-----------|---------------|
| The standards and the copies | `GET /charts` | |
| A chart's accounts | `GET /charts/standards/{chart}/accounts`, `GET /charts/copies/{id}/accounts` (the standard's, as the copy changed them, and its own) | |
| Copies | `POST /charts/copies` (from a standard or a copy; a name once whatever the case, else 409), `PUT /charts/copies/{id}` (rename; a name another copy has: 409), `DELETE /charts/copies/{id}` (not the one in use: 409) | `chart.copy_added`, `chart.copy_renamed`, `chart.copy_deleted` |
| A copy's accounts | `PUT /charts/copies/{id}/accounts/{number}` (name, category, description, examples; of a standard's account only what differs is kept), `POST /charts/copies/{id}/accounts` (an own account: four digits, neither in the standard nor in the copy, else 409), `PUT …/{number}/unused`, `DELETE …/{number}/changes` (back to the standard), `DELETE …/{number}` (own accounts only, else 400) | `chart.account_changed`, `chart.account_added`, `chart.account_unused`, `chart.account_reset`, `chart.account_removed` |

As for the settings, the audit entries name the fields (an account's as `4930.name`), and the change log keeps what they said, with the copy they belong to.

The chart in use is a standard or a copy, rechnum's SKR 03 until the organization chooses another (ADR 0058). A copy in use cannot be deleted; choosing a copy holds it, so one deleted at the same moment is not chosen.

```mermaid
sequenceDiagram
    actor A as Owner or admin
    participant F as Frontend
    participant B as Backend

    A->>F: Copies SKR 03
    F->>B: POST /charts/copies (fromStandard SKR03, a name)
    B->>B: A copy with nothing changed yet. Change log, audit entry chart.copy_added
    B-->>F: 201 with the copy

    A->>F: Uses the copy
    F->>B: PUT /settings/chart (copy)
    B->>B: Holds the copy, so a delete at the same moment waits. Change log, audit entry organization.chart_changed
    B-->>F: 200 with the chart in use

    A->>F: Opens the copy in use: no "Delete", the page says it cannot be deleted
    opt Another member chose the copy meanwhile
        A->>F: Deletes the copy
        F->>B: DELETE /charts/copies/{id}
        B-->>F: 409: it is in use
    end

    A->>F: Uses SKR 03 again, then deletes the copy
    F->>B: PUT /settings/chart (chart SKR03), DELETE /charts/copies/{id}
    B->>B: Change log, audit entries organization.chart_changed, chart.copy_deleted
    B-->>F: 200, 204
```

An account of a copy is the standard's, changed, or the copy's own; any of them can be set aside, so the analysis no longer proposes it. A copy keeps a row for an account only while something differs from the standard:

```mermaid
stateDiagram-v2
    [*] --> Standard: in the standard
    [*] --> Own: POST …/accounts (four digits, in neither the standard nor the copy)
    Standard --> Changed: PUT …/{number}, parts that differ
    Changed --> Standard: DELETE …/{number}/changes, or PUT with the standard's texts again
    Changed --> Changed: PUT …/{number}
    Own --> Own: PUT …/{number}
    Own --> [*]: DELETE …/{number}
    note right of Standard
        Any account: PUT …/{number}/unused sets it aside or uses it again.
        Back to the standard keeps it set aside.
        A standard's account is not removed (400), only set aside.
    end note
```

## Setting up an organization

A new organization gives what the analysis needs of it when it is set up (ADR 0064, #515): its type, its name and head office, its lines of business, and its tax ids with the small-business choice. The setup page asks for it in four steps, kept in the browser while going back and forth, and sends it all at once (#516); the head office and at least one line of business are required.

```mermaid
sequenceDiagram
    actor U as User
    participant F as Frontend
    participant O as Organization module
    participant A as Analysis module

    U->>F: Type, name and head office, lines of business, tax ids (four steps)
    Note over U,F: Each step checked before the next: errors at their fields
    F->>O: POST /api/organizations
    opt a type not open yet, no head office or line of business, or a part incomplete (no street, not a German postcode)
        O-->>F: 400 from the request's check, nothing set up
    end
    Note over O,A: One transaction
    O->>O: The organization, its owner, audit entry organization.created
    O-)A: OrganizationSetUp, in the new organization
    A->>A: The head office as its first site, the lines of business, the tax ids, each by its setting's rules, with its audit and change-log entries, by the owner
    alt a part refused by its setting's rules
        A-->>F: 400, nothing set up
    else
        O-->>F: 201, the organization with the user its owner
    end
```

- Only a company can be set up for now; an advisor or bookkeeping firm is refused (`400`) until mandates exist (ADR 0021).
- The head office takes the organization's name when it is set up and is a value of its own afterwards; it must have a street, a German postcode and a city.
- The settings still change each part later, but keep the head office and at least one line of business (ADR 0065, #525).
