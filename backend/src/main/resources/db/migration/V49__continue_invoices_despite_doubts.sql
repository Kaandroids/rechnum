-- A person's continuation of an invoice despite its reading's doubts (ADR 0061): who continued it, when, their note and
-- the doubts they confirmed, each as {"field": ..., "doubt": ...}. While every doubt the invoice is judged to have is
-- among those, it counts as having none. A later continuation, of a doubt a correction brought, replaces it. The note
-- may name people: it stays with the invoice, and so goes with its document (GDPR Art. 17); the audit log keeps its
-- hash only (ADR 0042). On invoices, under their row-level security.
alter table invoices
    add column continued_at timestamptz,
    add column continued_by uuid,
    add column continued_note text,
    add column continued_doubts jsonb,
    add constraint invoices_continued_check check (
        (continued_at is null) = (continued_by is null)
        and (continued_at is null) = (continued_doubts is null)
        and (continued_at is not null or continued_note is null)),
    add constraint invoices_continued_note_check check (char_length(continued_note) <= 500);

grant update (continued_at, continued_by, continued_note, continued_doubts) on invoices to rechnum_app;
