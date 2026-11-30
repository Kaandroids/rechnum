package de.rechnum.invoice;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;

/**
 * Whether a booking key a person gave fits the invoice (ADR 0053): DATEV's three-digit tax keys
 * (Steuerschlüssel-Tabelle 2027, Dok.-Nr. 0907055). One that does not is a check, never a block (ADR 0050): a person
 * may know better, as for a reverse charge whose kind of service no rule can tell.
 */
final class BookingKeys {

    // Input tax 401/402 and the other 4xx keys of input tax; output tax 1xx on a self-billing credit note.
    private static final Pattern INPUT_TAX = Pattern.compile("4[0-9]{2}");
    private static final Pattern OUTPUT_TAX = Pattern.compile("1[0-9]{2}");
    // Every § 13b case: 501/502 at home, 506/507 from the EU, 511/512 from outside, 52x construction, 55x cleaning …
    private static final Pattern REVERSE_CHARGE = Pattern.compile("5[0-9]{2}");
    private static final Pattern INTRA_COMMUNITY_ACQUISITION = Pattern.compile("7[0-9]{2}");
    private static final Pattern RATE = Pattern.compile("amounts\\.rates\\[\\d+]\\.rate");
    private static final Set<String> WITHOUT_INPUT_TAX = Set.of("SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME");

    private BookingKeys() {}

    /**
     * Why a person's key is doubtful on the invoice as it now stands; empty if it is not. Judged again whenever the
     * invoice is, as its tax case, kind or rates may change after the choice.
     *
     * @param values the invoice's values as data, by field
     * @param taxCase as the rules judged it (ADR 0050); null or unclear where nothing tells it, which leaves any key
     * @param smallBusiness the organization is a small business (§ 19 UStG), which deducts no input tax
     * @param automatic the account is an automatic one, which takes no key and claims input tax itself
     * @param key null for none
     */
    static List<String> doubts(
            Map<String, String> values,
            int place,
            @Nullable String taxCase,
            boolean smallBusiness,
            boolean automatic,
            @Nullable String key) {
        // A self-billing credit note is the organization's sale; a position that prints no rate is taxed at the
        // invoice's, when it has one only: as the assignment takes them (InvoiceTaking).
        var outgoing = "GUTSCHRIFT".equals(values.get("document.kind"));
        // An invoice to a small business claims no input tax, as the rule keys it (BookingKeying): an automatic
        // account or a key of input tax would claim some.
        if (smallBusiness && !outgoing) {
            if (automatic || (key != null && INPUT_TAX.matcher(key).matches())) {
                return List.of(AccountDoubt.KEY_SMALL_BUSINESS.name());
            }
            // Booked gross whatever its rate: no key is what fits.
            if (key == null && "REGULAR".equals(taxCase)) {
                return List.of();
            }
        }
        if (automatic) {
            // As the rule says it of its own proposal (BookingKeying).
            if (key == null && taxCase != null && WITHOUT_INPUT_TAX.contains(taxCase)) {
                return List.of(AccountDoubt.KEY_AUTOMATIC_WITHOUT_INPUT_TAX.name());
            }
            return key == null ? List.of() : List.of(AccountDoubt.KEY_DOES_NOT_FIT.name());
        }
        var rate = values.getOrDefault("positions[" + place + "].rate", onlyRate(values));
        return fits(outgoing, taxCase, rate, key) ? List.of() : List.of(AccountDoubt.KEY_DOES_NOT_FIT.name());
    }

    /**
     * @param outgoing a self-billing credit note: the organization's sale
     * @param rate the position's VAT rate as data, such as "19"; null where neither it nor the invoice tells one
     */
    static boolean fits(boolean outgoing, @Nullable String taxCase, @Nullable String rate, @Nullable String key) {
        if (taxCase == null) {
            return true;
        }
        return switch (taxCase) {
            // At 0 % there is nothing to claim: none fits, as the rule sets none.
            case "REGULAR" ->
                key == null
                        ? zero(rate)
                        : (outgoing ? OUTPUT_TAX : INPUT_TAX).matcher(key).matches();
            case "REVERSE_CHARGE" -> key != null && REVERSE_CHARGE.matcher(key).matches();
            case "INTRA_COMMUNITY_ACQUISITION" ->
                key != null && INTRA_COMMUNITY_ACQUISITION.matcher(key).matches();
            // No input tax to claim: a key would claim some.
            case "SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME" -> key == null;
            default -> true;
        };
    }

    private static @Nullable String onlyRate(Map<String, String> values) {
        var rates = values.keySet().stream()
                .filter(field -> RATE.matcher(field).matches())
                .toList();
        return rates.size() == 1 ? values.get(rates.getFirst()) : null;
    }

    private static boolean zero(@Nullable String rate) {
        try {
            return rate != null && new BigDecimal(rate).signum() == 0;
        } catch (NumberFormatException e) {
            // A rate that is no number tells nothing: no key may be right.
            return true;
        }
    }
}
