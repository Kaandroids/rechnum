package de.rechnum.invoice;

import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * The booking key of a small business's invoice (§ 19 UStG, ADR 0066), one rule for the assignment's proposal and a
 * person's choice alike. A small business charges no VAT and deducts no input tax: its purchases and its sales are
 * booked without a key and on an account that computes none. The tax of a reverse charge or an acquisition it owes all
 * the same, without deducting it, and no three-digit key says only that: a person settles it, whatever key it has.
 */
public final class SmallBusinessKeys {

    private SmallBusinessKeys() {}

    /**
     * Why the key is doubtful for a small business; null where the tax case is unclear, which the general rules judge.
     *
     * @param taxCase as the rules judged it (ADR 0050); null where nothing tells it
     * @param automatic the account computes its tax itself
     * @param key DATEV's three-digit tax key; null for none
     */
    public static @Nullable List<String> doubts(@Nullable String taxCase, boolean automatic, @Nullable String key) {
        if (taxCase == null || "UNCLEAR".equals(taxCase)) {
            return null;
        }
        var owed = "REVERSE_CHARGE".equals(taxCase) || "INTRA_COMMUNITY_ACQUISITION".equals(taxCase);
        return automatic || owed || key != null ? List.of(AccountDoubt.KEY_SMALL_BUSINESS.name()) : List.of();
    }
}
