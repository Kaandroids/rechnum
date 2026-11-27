package de.rechnum.invoice;

import java.util.UUID;

/**
 * Where the account assignment of an invoice stands (ADR 0053), as its window shows it. The analysis implements it, so
 * the dependency runs from the analysis to the invoices only.
 */
public interface AccountAssignment {

    /**
     * In the caller's transaction and in the given organization.
     *
     * @param status how the invoice is judged now
     * @param checked whether a person checked it
     */
    State of(UUID organizationId, UUID documentId, InvoiceStatus status, boolean checked);

    enum State {
        /** The organization chose no chart of accounts: none are proposed, nor needed to check the invoice. */
        NO_CHART,
        /** The reading has doubts a person is to clear first (#433). */
        WAITING,
        /** Under way: "Wird kontiert". */
        RUNNING,
        /** Done; the accounts it proposed are the positions'. */
        DONE,
        /** It failed, after its attempts. */
        FAILED,
        /** It did not run, as for an invoice checked before the organization chose a chart. */
        NONE
    }
}
