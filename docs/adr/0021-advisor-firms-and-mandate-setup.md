# 0021. Advisor firms and mandate setup

- Status: Accepted, scope permissions specified by 0022
- Date: 2026-10-22

## Context

ADR 0004 defines mandates as the link from an advisor organization to a client organization, but leaves open who sets one up, how advisor firms are told apart from companies, and how the staff of an advisor firm get access. A tax advisor (StB) is a person appointed by the chamber (§ 40 StBerG), but the work is done by a firm: several advisors, employees who are not advisors, sometimes a Steuerberatungsgesellschaft (§ 49 StBerG), and one bill. A firm can have hundreds of clients. The client, not the advisor, must keep its records (§ 147 AO), so the archive (ADR 0016) has to stay with the client when it changes advisors.

## Decision

- **Organization types.** `COMPANY` (a client), `ADVISOR_FIRM` (tax advisors) and `BOOKKEEPING_FIRM` (bookkeeping offices, which may only do current bookkeeping, § 6 Nr. 3 and 4 StBerG). The type is chosen when an organization is created and never changes.
- **Verified firms.** An advisor or bookkeeping firm uploads proof when it registers (Bestellungsurkunde, Anerkennungsurkunde or a qualification certificate). rechnum staff check it manually in the admin console (ADR 0007). Until then, the firm cannot invite clients or accept mandates. A member can be marked as a verified professional (Berufsträger); the mark is shown to clients but grants no permission.
- **Staff belong to their own firm.** Employees are invited once into their firm and get a role there. They never become members of client organizations.
- **Mandates.** A mandate is a record, not an organization:
  - `tenant_id` is the client organization, because the data is the client's; `advisor_org_id` is the firm.
  - Its scope is the set of permissions the client grants; `valid_from` and `valid_to` mark its period.
  - At most one active mandate per firm and client; a client can have several firms with different scopes.
  - It is never deleted; working together again after an end creates a new mandate.
- **Setting up a mandate.**
  - A firm invites a client by email (required); a client can also invite a firm. There are no bulk invitations.
  - The client signs in or signs up through the link, chooses or creates the company, accepts the terms of service and the data processing agreement, and confirms the scope. Only the client's `OWNER` confirms and later changes the scope.
  - The client is the `OWNER` of its organization from the start. A firm never owns a client organization, so nothing has to be handed over when the client changes advisors.
  - Before the client confirms, the firm cannot work for that client.
  - Engagement documents and signatures are decided separately (#123).
- **Assigning staff.** A firm's `OWNER` or `ADMIN` assigns members to mandates, one by one or by giving a member access to all mandates of the firm. By default, a member sees only the mandates assigned to them.
- **Access.** A member of a firm works in a client organization by selecting it through the mandate: the access token carries the client as `org` (ADR 0019) and the mandate as `mandate`. Every request checks that the mandate is active, the user is still a member of the firm and is assigned to the mandate. The permissions are the user's role in the firm intersected with the mandate's scope.
- **Ending a mandate.** Either side can end it at any time. Access ends with the next request; the audit history of the mandate period stays visible to both (ADR 0004).

## Consequences

- One invitation per employee, no matter how many clients the firm has; when an employee leaves, ending one membership ends all their access.
- The client's archive never depends on its advisor.
- Onboarding a client needs one action by the client; firms track open invitations instead.
- rechnum needs an admin console (#31) and staff time to verify firms before advisor features can go live.
- Uploaded proof documents contain personal data; their retention period must be added to ADR 0017.
- Membership checks for tenant-owned endpoints extend to mandates; RLS policies of the mandate tables also allow the firm's rows (ADR 0020).
- Open: whether bookkeeping offices may do everything rechnum offers to them (legal review), and the exact permission list for scopes (decided with the permission model, #113).
