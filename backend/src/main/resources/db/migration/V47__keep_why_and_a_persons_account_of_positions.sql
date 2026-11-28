-- What the invoice window shows under "Warum?" (ADR 0053): how the analysis described the position and the candidates it
-- chose among, each with its similarity to the description. Like the reason, the description may repeat what the
-- position says: it goes with the invoice, and so with its document (GDPR Art. 17).
alter table invoice_position_accounts add column description text;
alter table invoice_position_accounts add column candidates jsonb not null default '[]';

-- Whether the account is an automatic one (Automatikkonto) of the chart it was chosen from: it takes no booking key and
-- claims input tax itself, which a person's key is judged by again as the invoice changes.
alter table invoice_position_accounts add column automatic boolean not null default false;

-- An account a person chose (ADR 0053): it stands, no later assignment overwrites it while the position says the same,
-- and it is what learning uses. Such a row may have no run, as for a position the assignment gave none.
alter table invoice_position_accounts add column chosen_by uuid;
alter table invoice_position_accounts alter column run_id drop not null;
alter table invoice_position_accounts add constraint invoice_position_accounts_chosen_check
    check (run_id is not null or chosen_by is not null);

grant update (description, candidates, automatic, chosen_by) on invoice_position_accounts to rechnum_app;
