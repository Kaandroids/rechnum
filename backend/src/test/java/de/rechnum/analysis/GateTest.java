package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.Gate.Decision;
import de.rechnum.analysis.Gate.Result;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class GateTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final Gate gate = new Gate();

    @ParameterizedTest
    @ValueSource(
            strings = {
                "RECHNUNG",
                "ABSCHLAGSRECHNUNG",
                "SCHLUSSRECHNUNG",
                "ANZAHLUNGSRECHNUNG",
                "RECHNUNGSKORREKTUR",
                "GUTSCHRIFT",
                "QUITTUNG"
            })
    void aDocumentThatIsBookedBecomesAnInvoice(String kind) {
        var decision = Gate.decide(read(kind, false));

        assertThat(decision).isEqualTo(new Decision(Result.INVOICE, kind));
        assertThat(gate.endsRun(json.valueToTree(decision))).isFalse();
    }

    // Nothing of these is booked: no invoice, and nothing after the gate is worked or paid for.
    @ParameterizedTest
    @ValueSource(strings = {"MAHNUNG", "ANGEBOT", "AUFTRAGSBESTAETIGUNG", "LIEFERSCHEIN", "PROFORMA", "SONSTIGES"})
    void anyOtherDocumentBecomesNoneAndEndsTheRun(String kind) {
        var decision = Gate.decide(read(kind, false));

        assertThat(decision).isEqualTo(new Decision(Result.NOT_AN_INVOICE, kind));
        assertThat(gate.endsRun(json.valueToTree(decision))).isTrue();
    }

    // One invoice cannot stand for a file of several, whatever kind the first of them is.
    @Test
    void aFileOfSeveralDocumentsBecomesNoInvoice() {
        var decision = Gate.decide(read("RECHNUNG", true));

        assertThat(decision).isEqualTo(new Decision(Result.SEVERAL_DOCUMENTS, "RECHNUNG"));
        assertThat(gate.endsRun(json.valueToTree(decision))).isTrue();
    }

    // Every kind the schema of call A allows is decided one way or the other.
    @Test
    void decidesEveryKindCallACanGive() throws IOException {
        var schema = json.readTree(Files.readString(
                Path.of("src/main/resources/analysis/call-a/schema-v" + DocumentReading.VERSION + ".json")));
        var kinds = schema.at("/properties/document/properties/kind/properties/value/enum");

        assertThat(kinds).hasSizeGreaterThan(10);
        assertThat(Gate.INVOICES)
                .allMatch(invoice ->
                        kinds.valueStream().anyMatch(kind -> kind.asString().equals(invoice)));
    }

    // The same input fails the same way: not tried again.
    @Test
    void anInputThatIsNotBuiltAsCallAGivesItIsNotTriedAgain() {
        for (var malformed : new String[] {
            "{}",
            "{\"document\": {\"kind\": {\"value\": 7}, \"severalDocuments\": {\"value\": false}}}",
            "{\"document\": {\"kind\": {\"value\": \"RECHNUNG\"}, \"severalDocuments\": {\"value\": \"no\"}}}"
        }) {
            assertThatThrownBy(() -> Gate.decide(json.readTree(malformed))).isInstanceOf(NoUseTryingAgain.class);
        }
    }

    // The real model's answers: the invoices pass, the delivery note and the newsletter do not.
    @Test
    void decidesTheSampleDocuments() throws IOException {
        try (Stream<Path> recordings = Files.list(Path.of("src/main/resources/analysis/recorded/call-a-v1"))) {
            var results = recordings
                    .map(recording -> {
                        try {
                            return Gate.decide(json.readTree(Files.readString(recording)));
                        } catch (IOException e) {
                            throw new java.io.UncheckedIOException(e);
                        }
                    })
                    .toList();

            assertThat(results).hasSize(12);
            assertThat(results)
                    .filteredOn(decision -> decision.result() == Result.INVOICE)
                    .hasSize(9);
            assertThat(results)
                    .filteredOn(decision -> decision.result() == Result.NOT_AN_INVOICE)
                    .extracting(Decision::kind)
                    .containsExactlyInAnyOrder("LIEFERSCHEIN", "SONSTIGES", "SONSTIGES");
        }
    }

    private JsonNode read(String kind, boolean several) {
        return json.readTree("""
                {"document": {"kind": {"value": "%s", "confidence": 100},
                              "severalDocuments": {"value": %s, "confidence": 100}}}""".formatted(kind, several));
    }
}
