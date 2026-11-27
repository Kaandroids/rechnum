package de.rechnum.analysis;

import de.rechnum.invoice.AccountAssignment;
import de.rechnum.invoice.InvoiceStatus;
import de.rechnum.invoice.Invoices;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Where an invoice's account assignment stands, by its last run, or why it has none (ADR 0053). */
@Component
class AccountAssignmentState implements AccountAssignment {

    private final JdbcClient jdbc;
    private final Invoices invoices;
    private final ChartSettings charts;

    AccountAssignmentState(JdbcClient jdbc, Invoices invoices, ChartSettings charts) {
        this.jdbc = jdbc;
        this.invoices = invoices;
        this.charts = charts;
    }

    @Override
    public State of(UUID organizationId, UUID documentId) {
        // A cancelled run says nothing: the trash or a newer run ended it, and a newer one, if any, is the last.
        var last = jdbc.sql("""
                        select status from analysis_runs
                        where tenant_id = ? and document_id = ? and pipeline = 'ACCOUNTS' and status <> 'CANCELLED'
                        order by created_at desc, id desc limit 1""")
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
        var chart = charts.inUse(organizationId);
        if (chart.chart() == null && chart.copy() == null) {
            return State.NO_CHART;
        }
        var invoice = invoices.standing(organizationId, documentId);
        return invoice.isPresent() && !invoice.get().checked() && invoice.get().status() == InvoiceStatus.ACTION_NEEDED
                ? State.WAITING
                : State.NONE;
    }
}
