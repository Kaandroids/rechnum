package de.rechnum.invoice;

import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Which doubts stop an invoice and which are information (ADR 0062): the one place that says so, for the judgement of
 * its reading, for its accounts and for what the API tells about each doubt.
 *
 * <p>A doubt stops when it is certain and needs a person: a value the law requires is missing, a value cannot be read
 * as what it should be, amounts do not add up, or a position has no account it can be booked to. Only these make an
 * invoice need action, hold its account assignment (ADR 0056) and are confirmed by continuing it (ADR 0061). Every
 * other doubt may be fine, such as a value read with little confidence or an IBAN whose check digits do not fit: it is
 * found, kept and shown, and stops nothing. The organization's thresholds only mark (ADR 0062).
 */
public final class Doubts {

    // The doubts that stop an invoice; each is named by the code that finds it.
    static final Set<String> STOPPING = Set.of(
            // A value § 14 (4) UStG requires, or § 33 UStDV for a small invoice, is not on the document (Assessment).
            "REQUIRED_MISSING",
            // A value that cannot be read as what it should be (Normalised.Doubt, Assessment.Doubt).
            "NOT_A_DATE",
            "IMPLAUSIBLE_DATE",
            "PERIOD_ENDS_BEFORE_IT_STARTS",
            "NOT_AN_AMOUNT",
            "AMBIGUOUS_AMOUNT",
            "NOT_A_RATE",
            "NOT_A_NUMBER",
            "AMBIGUOUS_NUMBER",
            "AMBIGUOUS_CURRENCY",
            "UNKNOWN_CURRENCY",
            "NOT_DAYS",
            "PAGE_WITHOUT_TEXT",
            // Amounts that do not add up (AmountChecks.Failed).
            "SEVERAL_CURRENCIES",
            "RATE_AND_TAX_DO_NOT_FIT",
            "RATES_DO_NOT_ADD_UP",
            "NET_AND_TAX_ARE_NOT_GROSS",
            "ADVANCES_DO_NOT_ADD_UP",
            "POSITIONS_DO_NOT_ADD_UP",
            "POSITIONS_CUT_OFF",
            "POSITION_WITHOUT_AMOUNT",
            "NEGATIVE_ON_AN_INVOICE",
            // A position without an account it can be booked to (AccountDoubt).
            AccountDoubt.NO_ACCOUNT.name(),
            AccountDoubt.NOT_IN_CHART.name());

    // The doubts that are information only.
    static final Set<String> INFORMING = Set.of(
            // Evidence that may be fine: the thresholds only mark (Assessment.Doubt, and AccountDoubt by the same
            // name).
            "LOW_CONFIDENCE",
            "NOT_ON_THE_DOCUMENT",
            "AFTER_THE_DOCUMENT_ARRIVED",
            // Check digits and formats a supplier may print wrong while the invoice stands (Normalised.Doubt).
            "NOT_A_VAT_ID",
            "VAT_ID_CHECK_DIGIT",
            "VAT_ID_OF_UNKNOWN_COUNTRY",
            "NOT_A_TAX_NUMBER",
            "UNKNOWN_COUNTRY",
            "NOT_AN_IBAN",
            "IBAN_CHECK_DIGITS",
            "NOT_A_BIC",
            "WORKING_DAYS",
            // Checks of dates and rates that may have their reasons (AmountChecks.Failed).
            "UNKNOWN_RATE",
            "DUE_BEFORE_THE_INVOICE_DATE",
            "DISCOUNT_AFTER_THE_DUE_DATE",
            // An account's proposal and its booking key, which a person may know better (AccountDoubt).
            AccountDoubt.OUTSIDE_CANDIDATES.name(),
            AccountDoubt.KEY_AUTOMATIC_WITHOUT_INPUT_TAX.name(),
            AccountDoubt.KEY_SMALL_BUSINESS.name(),
            AccountDoubt.KEY_NOT_DERIVED.name(),
            AccountDoubt.KEY_TAX_CASE_UNCLEAR.name(),
            AccountDoubt.KEY_REVERSE_CHARGE_KIND.name(),
            AccountDoubt.KEY_RATE_ASSUMED.name(),
            AccountDoubt.KEY_DOES_NOT_FIT.name());

    private static final Set<String> PLACED =
            Stream.concat(STOPPING.stream(), INFORMING.stream()).collect(Collectors.toUnmodifiableSet());

    private static final Logger log = LoggerFactory.getLogger(Doubts.class);

    // Unknown codes already logged: every read of an invoice asks again, and once per code tells enough.
    private static final Set<String> REPORTED = ConcurrentHashMap.newKeySet();

    private Doubts() {}

    /**
     * Whether a doubt stops the invoice. A test holds every doubt the code names to one of the classes; one stored that
     * is neither, such as a code since renamed, stops and is logged once (ADR 0063): a person looks at the invoice,
     * rather than no one being able to open it.
     *
     * @param doubt as the code that found it names it, such as {@code NET_AND_TAX_ARE_NOT_GROSS}
     */
    public static boolean stops(String doubt) {
        if (STOPPING.contains(doubt)) {
            return true;
        }
        if (INFORMING.contains(doubt)) {
            return false;
        }
        if (REPORTED.add(doubt)) {
            log.warn("A doubt placed neither as stopping nor as informing stops: {}", doubt);
        }
        return true;
    }

    /**
     * Every doubt placed in either class: for the test that holds the codes the analysis and the accounts name to the
     * classes, both ways, which lives where it sees them.
     */
    public static Set<String> placed() {
        return PLACED;
    }

    /** Those of these doubts that stop the invoice, in their order. */
    public static List<String> stopping(List<String> doubts) {
        return doubts.stream().filter(Doubts::stops).toList();
    }
}
