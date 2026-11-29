package de.rechnum.analysis;

import org.jspecify.annotations.Nullable;

/**
 * A printed value turned into data (ADR 0039): the model reports what is printed, code reads it as what it should be.
 * The printed text stays with the model's answer; this is the value rechnum compares and calculates with.
 *
 * @param value the value in rechnum's own notation, such as a date as {@code 2026-11-16}; null if the printed text
 *     cannot be read as what it should be
 * @param doubt why the value is doubtful, or null if it reads as what it should be
 */
record Normalised(@Nullable String value, @Nullable Doubt doubt) {

    static Normalised of(String value) {
        return new Normalised(value, null);
    }

    static Normalised doubtful(@Nullable String value, Doubt doubt) {
        return new Normalised(value, doubt);
    }

    /**
     * Why a printed value is not taken as it is; shown to the person who checks the invoice. Which stops it,
     * {@link de.rechnum.invoice.Doubts} says.
     */
    enum Doubt {
        /** Not a date in any notation rechnum reads, or a day that does not exist. */
        NOT_A_DATE,
        /** A date in a year no document rechnum takes in can bear, as a mistyped or misread year gives. */
        IMPLAUSIBLE_DATE,
        /** A period whose last day lies before its first. */
        PERIOD_ENDS_BEFORE_IT_STARTS,
        /** Not built as a VAT identification number is, or not as its country builds them. */
        NOT_A_VAT_ID,
        /** A German VAT identification number whose check digit does not fit: mistyped or misread. */
        VAT_ID_CHECK_DIGIT,
        /** A VAT identification number of a country whose numbers rechnum does not know. */
        VAT_ID_OF_UNKNOWN_COUNTRY,
        /** Not built as a German tax number is. */
        NOT_A_TAX_NUMBER,
        /** A country rechnum does not know by this name. */
        UNKNOWN_COUNTRY,
        /** Not an amount in any notation rechnum reads. */
        NOT_AN_AMOUNT,
        /** Digits that read as two different amounts, such as 1.234: a thousand in German, one and a bit in English. */
        AMBIGUOUS_AMOUNT,
        /** Not a percentage. */
        NOT_A_RATE,
        /** Not a quantity or a unit price in any notation rechnum reads. */
        NOT_A_NUMBER,
        /** Digits that read as two different numbers, such as 1.000: a thousand in German, one in English. */
        AMBIGUOUS_NUMBER,
        /** A sign several currencies use, such as $ alone. */
        AMBIGUOUS_CURRENCY,
        /** Not a currency rechnum knows by this sign or code. */
        UNKNOWN_CURRENCY,
        /** Not a number of days. */
        NOT_DAYS,
        /** Working days, which are not counted: which days work, the document does not say. */
        WORKING_DAYS,
        /** Not built as an IBAN is. */
        NOT_AN_IBAN,
        /** An IBAN whose check digits do not fit: mistyped or misread. */
        IBAN_CHECK_DIGITS,
        /** Not built as a BIC is. */
        NOT_A_BIC
    }
}
