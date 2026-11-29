package de.rechnum.analysis;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * The values the law requires of an invoice that its document does not show (ADR 0062): a finding that stops it, on the
 * field where the value belongs. A value counts as shown when it is printed, whether or not it can be read: one that
 * cannot is a doubt of its own.
 *
 * <p>§ 14 (4) UStG: the supplier's and the recipient's full name and address (Nr. 1), the postcode only of an address
 * in Germany, as the product owner decided on 2026-11-29: abroad, name, street and city suffice, as not every country
 * has postcodes; the supplier's tax number or VAT id (Nr. 2), the invoice date (Nr. 3), the invoice number (Nr. 4), the
 * quantity and kind of what was supplied (Nr. 5), the net amount (Nr. 7), the tax rate and the tax amount, or a note
 * why no tax is charged (Nr. 8). The date of the supply (Nr. 6) is not required here: the product owner decided on
 * 2026-11-29 that its absence stops nothing.
 *
 * <p>§ 33 UStDV: an invoice of at most 250 euros gross (Kleinbetragsrechnung) needs only the supplier's full name and
 * address, the invoice date, the quantity and kind of what was supplied, the gross amount, and the tax rate or a note
 * of an exemption. Not for a reverse charge (§ 13b UStG) or an intra-community supply (§ 6a UStG), which § 33 sentence
 * 3 excludes; an amount in another currency than the euro, or one that cannot be read, is held to the full list (ADR
 * 0063).
 *
 * <p>A correction (Rechnungskorrektur) need only refer to the invoice it corrects (§ 31 (5) UStDV), and a credit note
 * may be a commercial one, which is no invoice at all; a self-billing one names the organization as the supplier, whose
 * tax number rechnum does not read. Neither is held to these lists.
 */
final class RequiredValues {

    /** The most a small invoice may come to, gross, in euros (§ 33 UStDV). */
    static final BigDecimal SMALL_INVOICE = new BigDecimal("250");

    private static final Set<String> NOT_HELD = Set.of("RECHNUNGSKORREKTUR", "GUTSCHRIFT");

    // A note saying why no German tax is charged: in place of the rate and the tax (§ 14 (4) Nr. 8 UStG).
    private static final List<String> NO_TAX_NOTES = List.of(
            "taxNotes.reverseCharge",
            "taxNotes.intraCommunitySupply",
            "taxNotes.smallBusiness",
            "taxNotes.exemption",
            "taxNotes.marginScheme",
            "taxNotes.travelServices",
            "taxNotes.triangularTrade");

    // The doubts saying the gross amount or the currency itself cannot be read, which alone hold a small invoice to the
    // full list (§ 33 UStDV): its amount is then unknown. Every other doubt leaves the amount as read: one read with
    // little confidence, or not found on the document, is information and may be right (ADR 0062); a page without text
    // or a sum that does not add up says nothing about whether this total is at most 250 euros, and stops the invoice
    // as a finding of its own (ADR 0063).
    private static final Set<String> UNREADABLE = Stream.of(
                    Normalised.Doubt.NOT_AN_AMOUNT,
                    Normalised.Doubt.AMBIGUOUS_AMOUNT,
                    Normalised.Doubt.NOT_A_NUMBER,
                    Normalised.Doubt.AMBIGUOUS_NUMBER,
                    Normalised.Doubt.AMBIGUOUS_CURRENCY,
                    Normalised.Doubt.UNKNOWN_CURRENCY,
                    AmountChecks.Failed.SEVERAL_CURRENCIES)
            .map(Enum::name)
            .collect(Collectors.toUnmodifiableSet());

    private static final String TAX_CHARGED = "amounts\\.tax|(amounts\\.rates|positions)\\[\\d+]\\.(rate|tax)";

    private static final List<String> ADDRESS = List.of("name", "street", "postcode", "city");
    private static final List<String> ADDRESS_ABROAD = List.of("name", "street", "city");

    private RequiredValues() {}

    /**
     * @param read call A's answer, with a person's corrections applied
     * @param normalised its normalisation: where the sender and the recipient are
     * @param amounts call B's and call C's values as the assessment judged them ({@link Assessment#amounts}); null for
     *     an invoice without them, whose amounts are then not asked for
     * @return the fields of the values missing, each where the value belongs, in the law's order
     */
    @SuppressWarnings("unchecked")
    static List<String> missing(JsonNode read, JsonNode normalised, @Nullable Map<String, Object> amounts) {
        if (NOT_HELD.contains(read.at("/document/kind/value").asString(""))) {
            return List.of();
        }
        var values = amounts == null
                ? Map.<String, Map<String, Object>>of()
                : (Map<String, Map<String, Object>>) amounts.get("values");
        var small = amounts != null && small(values);
        var missing = new ArrayList<String>();
        for (var part : address(normalised, "sender")) {
            require(read, "sender." + part, missing);
        }
        if (!small) {
            for (var part : address(normalised, "recipient")) {
                require(read, "recipient." + part, missing);
            }
            if (!shown(read, "sender.vatId") && !shown(read, "sender.taxNumber")) {
                // Either is enough: both are where one of them belongs.
                missing.add("sender.vatId");
                missing.add("sender.taxNumber");
            }
        }
        require(read, "identity.invoiceDate", missing);
        if (!small) {
            require(read, "identity.invoiceNumber", missing);
        }
        if (amounts == null) {
            return missing;
        }
        // The kind of what was supplied, in a summary or the positions; their quantity is not asked for, as a service's
        // extent stands in its words and a lump sum names none.
        if (!printed(values, "supply.description") && !anyPrinted(values, "positions\\[\\d+]\\.description")) {
            missing.add("supply.description");
        }
        var noTax = NO_TAX_NOTES.stream().anyMatch(note -> printed(values, note));
        // A small invoice is one whose gross amount is there (§ 33 Nr. 4 UStDV): one without is held to the full list.
        if (!small
                && !printed(values, "amounts.net")
                && !anyPrinted(values, "amounts\\.rates\\[\\d+]\\.net")
                // Where no tax is charged at all, the one total printed is the Entgelt itself (§ 14 (4) Nr. 7 UStG):
                // not where a rate or a tax besides the note charges some, as on a taxed position next to an exempt
                // one (ADR 0063).
                && !(noTax && !taxCharged(values) && printed(values, "amounts.gross"))) {
            missing.add("amounts.net");
        }
        if (!noTax && !anyPrinted(values, "(amounts\\.rates|positions)\\[\\d+]\\.rate")) {
            missing.add("amounts.rates[0].rate");
        }
        if (!small
                && !noTax
                && !printed(values, "amounts.tax")
                && !anyPrinted(values, "amounts\\.rates\\[\\d+]\\.tax")) {
            missing.add("amounts.tax");
        }
        return missing;
    }

    // Where the party is, by its country or its VAT id, as the tax rates are judged (AmountChecks): one the document
    // places nowhere is taken as in Germany.
    private static List<String> address(JsonNode normalised, String party) {
        var abroad = Normalisation.abroad(
                AmountChecks.normalisedOf(normalised.path(party).path("country")),
                AmountChecks.normalisedOf(normalised.path(party).path("vatId")));
        return abroad ? ADDRESS_ABROAD : ADDRESS;
    }

    // At most 250 euros gross, and neither a reverse charge nor an intra-community supply (§ 33 UStDV).
    private static boolean small(Map<String, Map<String, Object>> values) {
        var gross = gross(values);
        var currency = values.get("amounts.currency");
        var euro = currency == null || (readable(currency) && "EUR".equals(currency.get("value")));
        return gross != null
                && euro
                && gross.abs().compareTo(SMALL_INVOICE) <= 0
                && !printed(values, "taxNotes.reverseCharge")
                && !printed(values, "taxNotes.intraCommunitySupply");
    }

    // The gross amount as data, printed or computed from what is: what the invoice comes to.
    private static @Nullable BigDecimal gross(Map<String, Map<String, Object>> values) {
        var gross = values.get("amounts.gross");
        if (gross == null || !readable(gross) || !(gross.get("value") instanceof String amount)) {
            return null;
        }
        return new BigDecimal(amount);
    }

    @SuppressWarnings("unchecked")
    private static boolean readable(Map<String, Object> value) {
        return ((List<String>) value.get("doubts")).stream().noneMatch(UNREADABLE::contains);
    }

    // A rate or a tax amount printed, of the invoice, of a rate or of a position, that is not zero: one that cannot be
    // read may charge some.
    private static boolean taxCharged(Map<String, Map<String, Object>> values) {
        return values.entrySet().stream()
                .filter(entry -> entry.getKey().matches(TAX_CHARGED) && printed(values, entry.getKey()))
                .anyMatch(entry -> !(entry.getValue().get("value") instanceof String amount)
                        || !amount.matches("-?\\d+(\\.\\d+)?")
                        || new BigDecimal(amount).signum() != 0);
    }

    private static void require(JsonNode read, String field, List<String> missing) {
        if (!shown(read, field)) {
            missing.add(field);
        }
    }

    private static boolean shown(JsonNode read, String field) {
        var parts = field.split("\\.", 2);
        return !Assessment.isNotPrinted(read.path(parts[0]).get(parts[1]));
    }

    // Judged with the model's confidence: printed, not computed.
    private static boolean printed(Map<String, Map<String, Object>> values, String path) {
        var value = values.get(path);
        return value != null && value.containsKey("confidence");
    }

    private static boolean anyPrinted(Map<String, Map<String, Object>> values, String pattern) {
        return values.keySet().stream().anyMatch(path -> path.matches(pattern) && printed(values, path));
    }
}
