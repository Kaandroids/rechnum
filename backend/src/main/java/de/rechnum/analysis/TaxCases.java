package de.rechnum.analysis;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * The tax case of an invoice, as a hint with its reasons (ADR 0050): derived by rules from the tax notes call B read,
 * whether tax is shown, and the sender's country. It is not changed by hand and asks for no action; the booking key
 * that follows from it is set later by the account assignment, which gets the case and its reasons. It assumes the
 * organization received the invoice, as all the inbox holds for now.
 */
final class TaxCases {

    // The member states' prefixes as VAT ids and countries carry them: Greece's VAT ids say EL, its country code GR.
    private static final Set<String> EU = Set.of(
            "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "GR", "ES", "FI", "FR", "HR", "HU", "IE", "IT", "LT",
            "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK");

    private TaxCases() {}

    /** What an invoice says about its tax, read from it; never a decision. */
    enum Case {
        /** Tax shown by a sender in Germany, no note against it. */
        REGULAR,
        /** The recipient owes the tax: a note on § 13b, or the last buyer of a triangular trade (§ 25b). */
        REVERSE_CHARGE,
        /** Goods from another member state, tax-free there: the recipient declares the acquisition. */
        INTRA_COMMUNITY_ACQUISITION,
        /** A small business (§ 19 UStG): no input tax. */
        SMALL_BUSINESS,
        /** Exempt for another reason, such as § 4 UStG: no input tax. */
        EXEMPT,
        /** Margin scheme for used goods (§ 25a) or for travel services (§ 25): no tax shown, no input tax. */
        MARGIN_SCHEME,
        /** Nothing on the invoice tells: the account assignment decides. */
        UNCLEAR
    }

    /** Why a case was derived, each with the value it rests on, so a person sees it and its place on the document. */
    enum Reason {
        /** A note says so; {@code note} names which. */
        NOTE,
        /** Tax is shown. */
        TAX_SHOWN,
        /** No tax is shown. */
        NO_TAX_SHOWN,
        /** The sender is in Germany. */
        SENDER_IN_GERMANY,
        /** The sender is in another member state; {@code country} names which. */
        SENDER_IN_THE_EU,
        /** The sender is outside the EU; {@code country} names where. */
        SENDER_OUTSIDE_THE_EU,
        /** Nothing on the document says where the sender is. */
        SENDER_UNKNOWN
    }

    /**
     * @param values the output of call B's normalisation: its tax notes and amounts
     * @param normalised the output of call A's normalisation: the sender's country and VAT id
     */
    static Map<String, Object> derive(JsonNode values, JsonNode normalised) {
        var reasons = new ArrayList<Map<String, String>>();
        var notes = values.path("taxNotes");
        var where = sender(normalised);
        var shown = taxShown(values.path("amounts"));
        Case taxCase;
        if (noted(notes, "marginScheme", reasons) | noted(notes, "travelServices", reasons)) {
            taxCase = Case.MARGIN_SCHEME;
        } else if (noted(notes, "smallBusiness", reasons)) {
            taxCase = Case.SMALL_BUSINESS;
        } else if (noted(notes, "reverseCharge", reasons) | noted(notes, "triangularTrade", reasons)) {
            taxCase = Case.REVERSE_CHARGE;
        } else if (noted(notes, "intraCommunitySupply", reasons)) {
            taxCase = Case.INTRA_COMMUNITY_ACQUISITION;
        } else if (noted(notes, "exemption", reasons)) {
            taxCase = Case.EXEMPT;
        } else {
            // Without a note: tax shown by a sender not abroad is the rule, as call A's reading takes a sender of whom
            // nothing tells; anything else the invoice leaves open, such as a sender abroad charging its own
            // country's tax, or none and no note.
            var abroad = where.reason() == Reason.SENDER_IN_THE_EU || where.reason() == Reason.SENDER_OUTSIDE_THE_EU;
            taxCase = shown.isEmpty() || abroad ? Case.UNCLEAR : Case.REGULAR;
        }
        reasons.add(shown.isEmpty() ? reason(Reason.NO_TAX_SHOWN, "amounts.tax") : reason(Reason.TAX_SHOWN, shown));
        var place = reason(where.reason(), where.field());
        if (where.country() != null) {
            place.put("country", where.country());
        }
        reasons.add(place);
        var rates = new ArrayList<String>();
        for (var rate : values.path("amounts").path("rates")) {
            var percent = rate.at("/rate/value");
            if (percent.isString() && !rate.at("/rate/doubt").isString() && !rates.contains(percent.asString())) {
                rates.add(percent.asString());
            }
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("case", taxCase.name());
        result.put("rates", taxCase == Case.REGULAR ? rates : List.of());
        result.put("reasons", reasons);
        return result;
    }

    // A note printed, kept as a reason; | in the caller so both notes of a case are named.
    private static boolean noted(JsonNode notes, String note, List<Map<String, String>> reasons) {
        var value = notes.path(note).path("value");
        if (!value.isString() || value.asString().isBlank()) {
            return false;
        }
        var reason = reason(Reason.NOTE, "taxNotes." + note);
        reason.put("note", note);
        reasons.add(reason);
        return true;
    }

    // The rates that show tax above nothing, as the fields they stand in; empty when none does.
    private static String taxShown(JsonNode amounts) {
        var rates = amounts.path("rates");
        for (var index = 0; index < rates.size(); index++) {
            if (positive(rates.get(index).path("tax"))) {
                return "amounts.rates[" + index + "].tax";
            }
        }
        return positive(amounts.path("tax")) ? "amounts.tax" : "";
    }

    private static boolean positive(JsonNode amount) {
        return amount.path("value").isString()
                && !amount.path("doubt").isString()
                && new BigDecimal(amount.get("value").asString()).signum() != 0;
    }

    private record Where(
            Reason reason, String field, @Nullable String country) {}

    // Where the sender is, as far as the document tells: its country, or the one its VAT id names.
    private static Where sender(JsonNode normalised) {
        var country = normalised.at("/sender/country");
        if (country.path("value").isString() && !country.path("doubt").isString()) {
            return where(country.get("value").asString(), "sender.country");
        }
        var vatId = normalised.at("/sender/vatId");
        var doubt = vatId.path("doubt").asString("");
        if (vatId.path("value").isString() && (doubt.isEmpty() || doubt.equals("VAT_ID_OF_UNKNOWN_COUNTRY"))) {
            return where(vatId.get("value").asString().substring(0, 2), "sender.vatId");
        }
        // A German tax number, which only a sender in Germany has (§ 14 Abs. 4 Nr. 2 UStG).
        var taxNumber = normalised.at("/sender/taxNumber");
        if (taxNumber.path("value").isString() && !taxNumber.path("doubt").isString()) {
            return new Where(Reason.SENDER_IN_GERMANY, "sender.taxNumber", "DE");
        }
        return new Where(Reason.SENDER_UNKNOWN, "sender", null);
    }

    private static Where where(String code, String field) {
        if (code.equals("DE")) {
            return new Where(Reason.SENDER_IN_GERMANY, field, "DE");
        }
        return new Where(EU.contains(code) ? Reason.SENDER_IN_THE_EU : Reason.SENDER_OUTSIDE_THE_EU, field, code);
    }

    private static Map<String, String> reason(Reason reason, String field) {
        var entry = new LinkedHashMap<String, String>();
        entry.put("reason", reason.name());
        entry.put("field", field);
        return entry;
    }
}
