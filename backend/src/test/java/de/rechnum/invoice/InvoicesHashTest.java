package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.invoice.AnalysedInvoice.Value;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

class InvoicesHashTest {

    private static final Value NUMBER = new Value("identity.invoiceNumber", "RE 4711", "RE 4711", 100, List.of(), null);
    private static final Value DATE = value("16.11.2026", "2026-11-16");

    @Test
    void theSameValuesGiveTheSameHashInAnyOrder() {
        assertThat(Invoices.hash("salt", List.of(NUMBER, DATE)))
                .matches("[0-9a-f]{64}")
                .isEqualTo(Invoices.hash("salt", List.of(DATE, NUMBER)));
    }

    @Test
    void aChangedPrintedTextOrValueGivesAnotherHash() {
        var hash = Invoices.hash("salt", List.of(NUMBER, DATE));

        assertThat(Invoices.hash("salt", List.of(NUMBER, value("16.11.2026", "2026-11-17"))))
                .isNotEqualTo(hash);
        assertThat(Invoices.hash("salt", List.of(NUMBER, value("17.11.2026", "2026-11-16"))))
                .isNotEqualTo(hash);
        assertThat(Invoices.hash("salt", List.of(NUMBER))).isNotEqualTo(hash);
    }

    // The proof is of what was read, not of how sure the model was: that stands in the entry itself.
    @Test
    void confidenceAndDoubtsAreNotPartOfTheHash() {
        var doubted =
                new Value("identity.invoiceDate", "16.11.2026", "2026-11-16", 40, List.of("LOW_CONFIDENCE"), null);

        assertThat(Invoices.hash("salt", List.of(NUMBER, doubted)))
                .isEqualTo(Invoices.hash("salt", List.of(NUMBER, DATE)));
    }

    // Without it a date, of which there are few, could be found by trying them all once the invoice is gone.
    @Test
    void anotherSaltGivesAnotherHash() {
        assertThat(Invoices.hash("other", List.of(NUMBER, DATE)))
                .isNotEqualTo(Invoices.hash("salt", List.of(NUMBER, DATE)));
    }

    @Test
    void aMissingTextIsNotAnEmptyOneAndValuesDoNotRunIntoEachOther() {
        assertThat(Invoices.hash("salt", List.of(value(null, "x"))))
                .isNotEqualTo(Invoices.hash("salt", List.of(value("", "x"))));
        assertThat(Invoices.hash("salt", List.of(value("ab", "c"))))
                .isNotEqualTo(Invoices.hash("salt", List.of(value("a", "bc"))));
    }

    private static Value value(@Nullable String printed, String value) {
        return new Value("identity.invoiceDate", printed, value, 90, List.of(), null);
    }
}
