package de.rechnum.invoice;

import java.util.UUID;

/**
 * Where the account assignment of an invoice stands (ADR 0053), as its window shows it. The analysis implements it, so
 * the Java dependency runs from the analysis to the invoices only; the invoices' lists read the same in SQL, through
 * the view {@code account_assignment_standing} the analysis publishes (ADR 0044, #491).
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
        /**
         * The reading has doubts a person is to clear, or confirm by continuing the invoice, first (#433, ADR 0061).
         */
        WAITING,
        /** Under way: "Wird kontiert". */
        RUNNING,
        /** Done; the accounts it proposed are the positions'. */
        DONE,
        /** It failed, after its attempts. */
        FAILED,
        /** It did not run: the invoice was checked first, or recorded before rechnum assigned accounts. */
        NONE
    }
}
