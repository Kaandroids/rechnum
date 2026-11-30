package de.rechnum.analysis;

import de.rechnum.invoice.AccountDoubt;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * The account assignment's step "key" (ADR 0053): each position's booking key by rule, from the invoice's tax case,
 * where its sender is, the position's rate and its account. No model: the same inputs always give the same key.
 *
 * <p>The keys are DATEV's three-digit tax keys (Steuerschlüssel) as its table for SKR 03 and SKR 04 lists them
 * (Dok.-Nr. 0907055, 2027, unchanged from 2026), not the old two-digit BU keys it lists as before. An automatic account
 * computes its tax itself and takes none; an invoice without input tax (a small business, an exemption, the margin
 * scheme) takes none. Where the rule cannot tell, the key is the general one, or none, with a doubt a person settles in
 * "Bearbeiten".
 */
@Component
class BookingKeying implements AnalysisStep {

    static final String ID = "key";

    // DATEV's tax keys, by what they are for (Steuerschlüssel-Tabelle 2027, Dok.-Nr. 0907055).
    static final String INPUT_TAX_19 = "401";
    static final String INPUT_TAX_7 = "402";
    static final String OUTPUT_TAX_19 = "101";
    static final String OUTPUT_TAX_7 = "102";
    /** § 13b UStG, received, every kind of case: when nothing tells which. */
    static final String REVERSE_CHARGE_19 = "501";

    static final String REVERSE_CHARGE_7 = "502";
    /** Other service from another member state, § 13b Abs. 1 UStG. */
    static final String REVERSE_CHARGE_EU_19 = "506";

    static final String REVERSE_CHARGE_EU_7 = "507";
    /** Service of a company abroad, § 13b Abs. 2 Nr. 1 UStG. */
    static final String REVERSE_CHARGE_ABROAD_19 = "511";

    static final String REVERSE_CHARGE_ABROAD_7 = "512";
    /** Taxable intra-community acquisition, § 1a UStG. */
    static final String ACQUISITION_19 = "701";

    static final String ACQUISITION_7 = "702";

    private static final Set<TaxCases.Case> NO_INPUT_TAX =
            Set.of(TaxCases.Case.SMALL_BUSINESS, TaxCases.Case.EXEMPT, TaxCases.Case.MARGIN_SCHEME);
    private static final BigDecimal NINETEEN = new BigDecimal("19");
    private static final BigDecimal SEVEN = new BigDecimal("7");

    private final JsonMapper json;

    BookingKeying(JsonMapper json) {
        this.json = json;
    }

    @Override
    public String id() {
        return ID;
    }

    @Override
    public int version() {
        return 2;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                StepDescription.Kind.CODE,
                "Sets each position's booking key by rule, from the tax case, where the sender is, the rate, the"
                        + " account and whether the organization is a small business",
                List.of("take", AccountChoosing.ID),
                List.of("for each position: DATEV's tax key, or none, and why it is doubtful"));
    }

    @Override
    public Object run(StepContext context) {
        var taken = json.treeToValue(context.output("take"), InvoiceTaking.Taken.class);
        var chosen = json.treeToValue(context.output(AccountChoosing.ID), AccountChoosing.Choices.class);
        var parts = new HashMap<Integer, Map<String, String>>();
        taken.positions().forEach(position -> parts.put(position.place(), position.parts()));
        return new Keys(chosen.positions().stream()
                .map(one -> key(taken, one, parts.getOrDefault(one.place(), Map.of())))
                .toList());
    }

    /** The key of one position, by the rule; with why it is doubtful. */
    static Keyed key(InvoiceTaking.Taken taken, AccountChoosing.Chosen chosen, Map<String, String> parts) {
        if (chosen.account() == null) {
            return new Keyed(chosen.place(), null, List.of());
        }
        var taxCase = taken.taxCase() == null ? TaxCases.Case.UNCLEAR : TaxCases.Case.valueOf(taken.taxCase());
        var doubts = new ArrayList<String>();
        if (taken.smallBusiness() && !InvoiceTaking.OUTGOING.equals(taken.direction())) {
            return smallBusiness(chosen, taxCase);
        }
        if (chosen.automatic()) {
            // It computes input tax itself: on an invoice that has none to claim, it claims what is not there.
            if (NO_INPUT_TAX.contains(taxCase)) {
                doubts.add(AccountDoubt.KEY_AUTOMATIC_WITHOUT_INPUT_TAX.name());
            }
            return new Keyed(chosen.place(), null, doubts);
        }
        // A position that prints no rate is taxed at the invoice's, when it has one only.
        var rate = rate(parts.getOrDefault("rate", taken.onlyRate()));
        String key;
        if (InvoiceTaking.OUTGOING.equals(taken.direction())) {
            key = taxCase == TaxCases.Case.REGULAR ? byRate(rate, OUTPUT_TAX_19, OUTPUT_TAX_7, doubts) : null;
            if (key == null && doubts.isEmpty()) {
                doubts.add(AccountDoubt.KEY_NOT_DERIVED.name());
            }
            return new Keyed(chosen.place(), key, doubts);
        }
        key = switch (taxCase) {
            case REGULAR -> byRate(rate, INPUT_TAX_19, INPUT_TAX_7, doubts);
            case REVERSE_CHARGE -> reverseCharge(taken.senderPlace(), rate, doubts);
            case INTRA_COMMUNITY_ACQUISITION -> germanRate(rate, ACQUISITION_19, ACQUISITION_7, doubts);
            // No input tax to claim: nothing for a key to compute.
            case SMALL_BUSINESS, EXEMPT, MARGIN_SCHEME -> null;
            case UNCLEAR -> {
                doubts.add(AccountDoubt.KEY_TAX_CASE_UNCLEAR.name());
                yield null;
            }
        };
        return new Keyed(chosen.place(), key, doubts);
    }

    // A small business (§ 19 UStG) deducts no input tax: an invoice to it is booked at its gross amount, without a key
    // and on an account that claims none. The tax of a reverse charge or an acquisition it owes all the same, without
    // deducting it: no key of the table says only that, so a person sets it (#519).
    private static Keyed smallBusiness(AccountChoosing.Chosen chosen, TaxCases.Case taxCase) {
        if (chosen.automatic()) {
            return new Keyed(chosen.place(), null, List.of(AccountDoubt.KEY_SMALL_BUSINESS.name()));
        }
        return switch (taxCase) {
            case REVERSE_CHARGE, INTRA_COMMUNITY_ACQUISITION ->
                new Keyed(chosen.place(), null, List.of(AccountDoubt.KEY_SMALL_BUSINESS.name()));
            case UNCLEAR -> new Keyed(chosen.place(), null, List.of(AccountDoubt.KEY_TAX_CASE_UNCLEAR.name()));
            case REGULAR, SMALL_BUSINESS, EXEMPT, MARGIN_SCHEME -> new Keyed(chosen.place(), null, List.of());
        };
    }

    // The country tells which § 13b case it is when the sender is abroad; at home, or where nothing tells where the
    // sender is, it is one of several kinds (construction, cleaning, …) no rule can tell: the general key, for a
    // person to make it the right one.
    private static String reverseCharge(@Nullable String senderPlace, @Nullable BigDecimal rate, List<String> doubts) {
        return switch (senderPlace == null ? "" : senderPlace) {
            case "SENDER_IN_THE_EU" -> germanRate(rate, REVERSE_CHARGE_EU_19, REVERSE_CHARGE_EU_7, doubts);
            case "SENDER_OUTSIDE_THE_EU" -> germanRate(rate, REVERSE_CHARGE_ABROAD_19, REVERSE_CHARGE_ABROAD_7, doubts);
            default -> {
                doubts.add(AccountDoubt.KEY_REVERSE_CHARGE_KIND.name());
                yield germanRate(rate, REVERSE_CHARGE_19, REVERSE_CHARGE_7, doubts);
            }
        };
    }

    // The recipient owes the German tax, which such an invoice does not print (it prints none, or 0 %): 7 % when it
    // says so, else the standard rate, said to be assumed.
    private static String germanRate(@Nullable BigDecimal rate, String nineteen, String seven, List<String> doubts) {
        if (rate != null && rate.compareTo(SEVEN) == 0) {
            return seven;
        }
        if (rate == null || rate.compareTo(NINETEEN) != 0) {
            doubts.add(AccountDoubt.KEY_RATE_ASSUMED.name());
        }
        return nineteen;
    }

    // The tax printed: 19 % and 7 % have keys, 0 % needs none; another rate, or none printed, the rule cannot key.
    private static @Nullable String byRate(
            @Nullable BigDecimal rate, String nineteen, String seven, List<String> doubts) {
        if (rate != null && rate.compareTo(NINETEEN) == 0) {
            return nineteen;
        }
        if (rate != null && rate.compareTo(SEVEN) == 0) {
            return seven;
        }
        if (rate == null || rate.signum() != 0) {
            doubts.add(AccountDoubt.KEY_NOT_DERIVED.name());
        }
        return null;
    }

    // As the amounts' normalisation keeps it: a plain decimal.
    private static @Nullable BigDecimal rate(@Nullable String value) {
        if (value == null) {
            return null;
        }
        try {
            return new BigDecimal(value);
        } catch (NumberFormatException e) {
            // A rate that is no number tells nothing: the rule's doubt says so.
            return null;
        }
    }

    /** The positions keyed, in the order they were chosen. */
    record Keys(List<Keyed> positions) {}

    /**
     * @param place in call C's list, as the run took it
     * @param key DATEV's three-digit tax key; null for an automatic account, an invoice without input tax, an invoice
     *     to a small business, a rate of 0, or where the rule cannot tell, which a doubt then says
     * @param doubts why the key is doubtful: {@code KEY_TAX_CASE_UNCLEAR}, {@code KEY_REVERSE_CHARGE_KIND},
     *     {@code KEY_RATE_ASSUMED}, {@code KEY_NOT_DERIVED}, {@code KEY_AUTOMATIC_WITHOUT_INPUT_TAX},
     *     {@code KEY_SMALL_BUSINESS}; empty if it is not
     */
    record Keyed(int place, @Nullable String key, List<String> doubts) {}
}
