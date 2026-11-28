package de.rechnum.invoice;

import java.math.BigDecimal;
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

    private BookingKeys() {}

    /**
     * @param outgoing a self-billing credit note: the organization's sale
     * @param taxCase as the rules judged it (ADR 0050); null or unclear where nothing tells it, which leaves any key
     * @param automatic the account is an automatic one, which takes no key
     * @param rate the position's VAT rate as data, such as "19"; null where it prints none
     * @param key null for none
     */
    static boolean fits(
            boolean outgoing,
            @Nullable String taxCase,
            boolean automatic,
            @Nullable String rate,
            @Nullable String key) {
        if (automatic) {
            return key == null;
        }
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

    private static boolean zero(@Nullable String rate) {
        try {
            return rate != null && new BigDecimal(rate).signum() == 0;
        } catch (NumberFormatException e) {
            // A rate that is no number tells nothing: no key may be right.
            return true;
        }
    }
}
