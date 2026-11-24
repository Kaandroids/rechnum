package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.invoice.Invoices;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What an invoice is compared by when the repeat step looks for the same invoice (#343). */
class RepetitionTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void comparesBySenderNumberAndDay() {
        assertThat(Repetition.key(normalised("""
                        "vatId": {"value": "DE123456788"}, "taxNumber": null, "name": {"value": "Kaiser GmbH"}""")))
                .isEqualTo(new Invoices.SameInvoice("DE123456788", null, "Kaiser GmbH", "RE-1", "2026-11-16"));
    }

    // A wrong check digit still names the same sender on both invoices.
    @Test
    void takesADoubtfulValueThatHasOne() {
        assertThat(Repetition.key(normalised("""
                        "vatId": {"value": "DE123456789", "doubt": "VAT_ID_CHECK_DIGIT"},
                        "taxNumber": {"value": null, "doubt": "NOT_A_TAX_NUMBER"}""")))
                .isEqualTo(new Invoices.SameInvoice("DE123456789", null, null, "RE-1", "2026-11-16"));
    }

    @Test
    void comparesNothingWithoutASenderANumberOrADay() {
        assertThat(Repetition.key(normalised("\"name\": null"))).isNull();
        assertThat(Repetition.key(json.readTree("""
                        {"identity": {"invoiceNumber": null, "invoiceDate": {"value": "2026-11-16"}},
                         "sender": {"name": {"value": "Kaiser GmbH"}}}"""))).isNull();
        assertThat(Repetition.key(json.readTree("""
                        {"identity": {"invoiceNumber": {"value": "RE-1"},
                                      "invoiceDate": {"value": null, "doubt": "NOT_A_DATE"}},
                         "sender": {"name": {"value": "Kaiser GmbH"}}}"""))).isNull();
    }

    private JsonNode normalised(String sender) {
        return json.readTree("""
                {"identity": {"invoiceNumber": {"value": "RE-1"}, "invoiceDate": {"value": "2026-11-16"}},
                 "sender": {%s}}""".formatted(sender));
    }
}
