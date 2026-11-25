package de.rechnum.analysis;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * The tax case of an invoice, as a hint with its reasons (ADR 0050): derived by rules from the tax notes call B read,
 * whether tax is printed, and where the sender is. It is not changed by hand and asks for no action; the booking key
 * that follows from it is set later by the account assignment, which gets the case and its reasons. It assumes the
 * organization received the invoice, as all the inbox holds for now. Where a note and the rest do not agree, the case
 * is unclear: the hint never says more than the invoice does.
 */
final class TaxCases {

    private TaxCases() {}

    /** What an invoice says about its tax, read from it; never a decision. */
    enum Case {
        /** Tax printed by a sender not abroad, no note against it. */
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
        /** Nothing on the invoice tells, or what it tells does not agree: the account assignment decides. */
        UNCLEAR
    }

    /** Why a case was derived, each with the value it rests on, so a person sees it and its place on the document. */
    enum Reason {
        /** A note says so; {@code note} names which. */
        NOTE,
        /** Tax is printed. */
        TAX_SHOWN,
        /** No tax is printed. */
        NO_TAX_SHOWN,
        /** Tax is printed, but cannot be read as an amount. */
        TAX_UNREADABLE,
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
     * @param values call B's values as its normalisation reads them: the tax notes, the amounts, what was computed
     * @param normalised the output of call A's normalisation: the sender's VAT id, country and tax number
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> derive(Map<String, Object> values, JsonNode normalised) {
        var reasons = new ArrayList<Map<String, String>>();
        var notes = (Map<String, @Nullable Normalised>) values.get("taxNotes");
        var amounts = (Map<String, Object>) values.get("amounts");
        var computed = (Map<String, Object>) values.get("computed");
        var rates = (List<Map<String, @Nullable Object>>) amounts.get("rates");
        var where = sender(normalised);
        var tax = tax(amounts, rates, computed);
        var inTheEu = where.reason() == Reason.SENDER_IN_THE_EU;
        var abroad = inTheEu || where.reason() == Reason.SENDER_OUTSIDE_THE_EU;
        Case taxCase;
        if (noted(notes, "marginScheme", reasons) | noted(notes, "travelServices", reasons)) {
            taxCase = Case.MARGIN_SCHEME;
        } else if (noted(notes, "smallBusiness", reasons)) {
            taxCase = Case.SMALL_BUSINESS;
        } else if (noted(notes, "reverseCharge", reasons) | noted(notes, "triangularTrade", reasons)) {
            taxCase = Case.REVERSE_CHARGE;
        } else if (noted(notes, "intraCommunitySupply", reasons)) {
            // An acquisition needs goods from another member state: a note from anywhere else does not fit.
            taxCase = inTheEu ? Case.INTRA_COMMUNITY_ACQUISITION : Case.UNCLEAR;
        } else if (noted(notes, "exemption", reasons)) {
            // A service from another member state printed as tax-free is often one whose tax the recipient owes
            // (Art. 196 VAT Directive), not an exemption: left to the account assignment.
            taxCase = inTheEu ? Case.UNCLEAR : Case.EXEMPT;
        } else {
            // Without a note: tax printed by a sender not abroad is the rule, as call A's reading takes a sender of
            // whom nothing tells; anything else the invoice leaves open, such as a sender abroad charging its own
            // country's tax, or none and no note.
            taxCase = tax.reason() == Reason.TAX_SHOWN && !abroad ? Case.REGULAR : Case.UNCLEAR;
        }
        reasons.add(reason(tax.reason(), tax.field()));
        var place = reason(where.reason(), where.field());
        if (where.country() != null) {
            place.put("country", where.country());
        }
        reasons.add(place);
        var result = new LinkedHashMap<String, Object>();
        result.put("case", taxCase.name());
        result.put("rates", taxCase == Case.REGULAR ? printedRates(rates) : List.of());
        result.put("reasons", reasons);
        return result;
    }

    // A note printed, kept as a reason; | in the caller so both notes of a case are named.
    private static boolean noted(
            Map<String, @Nullable Normalised> notes, String note, List<Map<String, String>> reasons) {
        var value = notes.get(note);
        if (value == null || value.value() == null || value.value().isBlank()) {
            return false;
        }
        var reason = reason(Reason.NOTE, "taxNotes." + note);
        reason.put("note", note);
        reasons.add(reason);
        return true;
    }

    private record Tax(Reason reason, String field) {}

    // Whether tax is printed: a rate's tax or the total, as read, not as computed from other values. Not nothing: a
    // credit note's negative tax is tax printed too. One printed and unreadable says so, and decides nothing.
    private static Tax tax(
            Map<String, Object> amounts, List<Map<String, @Nullable Object>> rates, Map<String, Object> computed) {
        var fields = new LinkedHashMap<String, @Nullable Object>();
        for (var index = 0; index < rates.size(); index++) {
            fields.put("amounts.rates[" + index + "].tax", rates.get(index).get("tax"));
        }
        fields.put("amounts.tax", amounts.get("tax"));
        Tax unreadable = null;
        for (var field : fields.entrySet()) {
            if (!(field.getValue() instanceof Normalised value) || computed.containsKey(field.getKey())) {
                continue;
            }
            if (value.doubt() != null || value.value() == null) {
                unreadable = unreadable == null ? new Tax(Reason.TAX_UNREADABLE, field.getKey()) : unreadable;
            } else if (new BigDecimal(value.value()).signum() != 0) {
                return new Tax(Reason.TAX_SHOWN, field.getKey());
            }
        }
        return unreadable != null ? unreadable : new Tax(Reason.NO_TAX_SHOWN, "amounts.tax");
    }

    private static List<String> printedRates(List<Map<String, @Nullable Object>> rates) {
        var printed = new ArrayList<String>();
        for (var rate : rates) {
            if (rate.get("rate") instanceof Normalised percent
                    && percent.doubt() == null
                    && percent.value() != null
                    && !printed.contains(percent.value())) {
                printed.add(percent.value());
            }
        }
        return printed;
    }

    private record Where(
            Reason reason, String field, @Nullable String country) {}

    // Where the sender is for its tax: the VAT id it invoices under first, as a company abroad registered in Germany
    // charges German tax under a German one; then its address, then a German tax number. Not call A's rule for reading
    // a tax number, which goes by the address: here the registration decides. A VAT id that could not be read tells
    // nothing.
    private static Where sender(JsonNode normalised) {
        var vatId = normalised.at("/sender/vatId");
        var doubt = vatId.path("doubt").asString("");
        if (vatId.path("value").isString() && (doubt.isEmpty() || doubt.equals("VAT_ID_OF_UNKNOWN_COUNTRY"))) {
            return where(vatId.get("value").asString().substring(0, 2), "sender.vatId");
        }
        var country = normalised.at("/sender/country");
        if (country.path("value").isString() && !country.path("doubt").isString()) {
            return where(country.get("value").asString(), "sender.country");
        }
        // A German tax number, which only a sender in Germany has (§ 14 Abs. 4 Nr. 2 UStG).
        var taxNumber = normalised.at("/sender/taxNumber");
        if (taxNumber.path("value").isString() && !taxNumber.path("doubt").isString()) {
            return new Where(Reason.SENDER_IN_GERMANY, "sender.taxNumber", "DE");
        }
        return new Where(Reason.SENDER_UNKNOWN, "sender", null);
    }

    private static Where where(String code, String field) {
        var country = TaxIds.country(code);
        if (country.equals("DE")) {
            return new Where(Reason.SENDER_IN_GERMANY, field, "DE");
        }
        return new Where(
                TaxIds.inTheEu(country) ? Reason.SENDER_IN_THE_EU : Reason.SENDER_OUTSIDE_THE_EU, field, country);
    }

    private static Map<String, String> reason(Reason reason, String field) {
        var entry = new LinkedHashMap<String, String>();
        entry.put("reason", reason.name());
        entry.put("field", field);
        return entry;
    }
}
