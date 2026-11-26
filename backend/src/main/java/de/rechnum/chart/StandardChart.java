package de.rechnum.chart;

import java.util.List;
import java.util.Set;

/**
 * A version of one of rechnum's standard charts of accounts (ADR 0055). Shared by everyone who reads it, so its lists
 * cannot be changed.
 *
 * @param name such as {@code SKR03}
 * @param version raised with every change of the file, so a copy knows what it was made from; the file is named by it
 * @param source where its accounts come from
 * @param automaticCheckedAgainstDatev false while which accounts are automatic comes from AutoFin unchecked (#471)
 * @param categories rechnum's, each saying which invoices it applies to
 * @param accounts by number
 */
public record StandardChart(
        String name,
        int version,
        String source,
        boolean automaticCheckedAgainstDatev,
        List<Category> categories,
        List<Account> accounts) {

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
     * A category of accounts, rechnum's own: organizations do not define them (ADR 0055).
     *
     * @param code such as {@code EXPENSE}
     * @param name as people read it, such as "Ausgabe"
     * @param invoices the invoices its accounts are candidates for
     */
    public record Category(String code, String name, Set<Direction> invoices) {

        public Category {
            invoices = Set.copyOf(invoices);
        }
    }

    /**
     * An account as the assignment reads it (ADR 0053): its name, description and examples are what it is found by.
     *
     * @param number four digits, as DATEV numbers it
     * @param category the code of one of the chart's categories
     * @param description what it is for, and what it is not for
     * @param fitsFor costs or revenues it is meant for ("Passt für")
     * @param notFor what it is not for, with the right account in brackets ("Passt nicht für")
     * @param automatic whether DATEV computes its tax by itself, which decides the booking key (ADR 0053)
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
