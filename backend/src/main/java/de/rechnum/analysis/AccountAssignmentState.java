package de.rechnum.analysis;

import de.rechnum.invoice.AccountAssignment;
import de.rechnum.invoice.InvoiceStatus;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Where an invoice's account assignment stands, by its last run, or why it has none (ADR 0053). */
@Component
class AccountAssignmentState implements AccountAssignment {

    private final JdbcClient jdbc;

    AccountAssignmentState(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public State of(UUID organizationId, UUID documentId, InvoiceStatus status, boolean checked) {
        // The last run as the view the invoices' list reads says it, so both judge an invoice alike (#491).
        var last = jdbc.sql("""
                        select status from account_assignment_standing
                        where tenant_id = ? and document_id = ?""")
                .params(organizationId, documentId)
                .query(String.class)
                .optional();
        if (last.isPresent()) {
            return switch (last.get()) {
                case "QUEUED", "RUNNING" -> State.RUNNING;
                case "DONE" -> State.DONE;
                case "FAILED" -> State.FAILED;
                default -> throw new IllegalStateException("A run of status " + last.get());
            };
        }
        return !checked && status == InvoiceStatus.ACTION_NEEDED ? State.WAITING : State.NONE;
    }
}
