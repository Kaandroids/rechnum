package de.rechnum.chart;

import java.util.List;

/**
 * A version of one of rechnum's standard charts of accounts (ADR 0055). Shared by everyone who reads it, so its lists
 * cannot be changed.
 *
 * @param name such as {@code SKR03}
 * @param version raised with every change of the file, so a copy knows what it was made from; the file is named by it
 * @param source where its accounts come from
 * @param categories rechnum's, each saying which invoices it applies to
 * @param accounts by number
 */
public record StandardChart(
        String name, int version, String source, List<Category> categories, List<Account> accounts) {

    public StandardChart {
        categories = List.copyOf(categories);
        accounts = List.copyOf(accounts);
    }

    /** Which way an invoice goes: received from a supplier or sent to a customer. */
    public enum Direction {
        INCOMING,
        OUTGOING
    }

    /**
     * What kind of invoice a document is, as call A reads it: a category's accounts are candidates for some kinds only,
     * an advance payment's for an advance payment request, a reduction's for a correction.
     */
    public enum InvoiceKind {
        RECHNUNG,
        SCHLUSSRECHNUNG,
        QUITTUNG,
        ANZAHLUNGSRECHNUNG,
        ABSCHLAGSRECHNUNG,
        RECHNUNGSKORREKTUR,
        GUTSCHRIFT
    }

    /**
     * A category of accounts, rechnum's own: organizations do not define them (ADR 0055).
     *
     * @param code such as {@code EXPENSE}
     * @param name as people read it, such as "Ausgabe"
     * @param invoices the directions of the invoices its accounts are candidates for; none for accounts booked by rules
     *     or other entries, such as the bank, VAT or depreciation, never proposed for a position
     * @param kinds the kinds of invoice its accounts are candidates for; none with no direction
     */
    public record Category(String code, String name, List<Direction> invoices, List<InvoiceKind> kinds) {

        // In the file's order, which the pages show them in.
        public Category {
            invoices = List.copyOf(invoices);
            kinds = List.copyOf(kinds);
        }

        /** Whether its accounts are ever proposed for an invoice's position. */
        public boolean candidates() {
            return !invoices.isEmpty();
        }
    }

    /**
     * An account as the assignment reads it (ADR 0053): its name, description and examples are what it is found by.
     *
     * @param number four digits, as DATEV numbers it
     * @param category the code of one of the chart's categories
     * @param description what it is for, and what it is not for
     * @param fitsFor costs or revenues it is meant for ("Passt für")
     * @param notFor what is easily mixed up with it but not booked here, never naming another account ("Passt nicht
     *     für", ADR 0057)
     * @param automatic whether DATEV computes its tax by itself (AV, AM in DATEV's chart), which decides the booking
     *     key (ADR 0053)
     */
    public record Account(
            String number,
            String name,
            String category,
            String description,
            List<String> fitsFor,
            List<String> notFor,
            boolean automatic) {

        public Account {
            fitsFor = List.copyOf(fitsFor);
            notFor = List.copyOf(notFor);
        }
    }
}
