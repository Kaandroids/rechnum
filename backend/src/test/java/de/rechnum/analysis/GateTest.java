package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.Gate.Result;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class GateTest {

    private final JsonMapper json = JsonMapper.builder().build();
    // No person took a document as an invoice here; what a decision does is tested with decide.
    private final Gate gate = new Gate(new Takeovers(null, null, null) {
        @Override
        boolean taken(UUID organizationId, UUID documentId, String stoppedAs) {
            return false;
        }
    });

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
    void aDocumentThatIsBookedBecomesAnInvoiceAndTheRunGoesOn(String kind) {
        assertThat(Gate.decide(read(kind, false), false)).isEqualTo(Result.INVOICE);
        assertThat(endsTheRun(read(kind, false))).isFalse();
    }

    // Nothing of these is booked: no invoice, and nothing after the gate is worked or paid for.
    @ParameterizedTest
    @ValueSource(strings = {"MAHNUNG", "ANGEBOT", "AUFTRAGSBESTAETIGUNG", "LIEFERSCHEIN", "PROFORMA", "SONSTIGES"})
    void anyOtherDocumentBecomesNoneAndEndsTheRun(String kind) {
        assertThat(Gate.decide(read(kind, false), false)).isEqualTo(Result.NOT_AN_INVOICE);
        assertThat(endsTheRun(read(kind, false))).isTrue();
    }

    // One invoice cannot stand for a file of several, whatever kind the first of them is.
    @Test
    void aFileOfSeveralDocumentsBecomesNoInvoice() {
        assertThat(Gate.decide(read("RECHNUNG", true), false)).isEqualTo(Result.SEVERAL_DOCUMENTS);
        assertThat(Gate.decide(read("SONSTIGES", true), false)).isEqualTo(Result.SEVERAL_DOCUMENTS);
        assertThat(endsTheRun(read("RECHNUNG", true))).isTrue();
    }

    // A new kind in call A's schema has to be put on one side or the other: until then this fails, and so would the
    // run of a document of that kind, instead of the kind passing for "no invoice" without a word.
    @Test
    void everyKindCallACanGiveIsOnOneSideOfTheGate() throws IOException {
        var schema = json.readTree(Files.readString(
                Path.of("src/main/resources/analysis/call-a/schema-v" + DocumentReading.VERSION + ".json")));
        var kinds = new ArrayList<String>();
        schema.at("/properties/document/properties/kind/properties/value/enum")
                .forEach(kind -> kinds.add(kind.asString()));
        var decided = new ArrayList<>(Gate.INVOICES);
        decided.addAll(Gate.NO_INVOICES);

        assertThat(kinds).hasSizeGreaterThan(10);
        assertThat(decided).containsExactlyInAnyOrderElementsOf(kinds);
        assertThatThrownBy(() -> Gate.decide(read("STORNORECHNUNG", false), false))
                .isInstanceOf(NoUseTryingAgain.class)
                .hasMessageContaining("STORNORECHNUNG");
    }

    // The same input fails the same way: not tried again.
    @Test
    void anInputThatIsNotBuiltAsCallAGivesItIsNotTriedAgain() {
        for (var malformed : new String[] {
            "{}",
            "{\"document\": {\"kind\": {\"value\": 7}, \"severalDocuments\": {\"value\": false}}}",
            "{\"document\": {\"kind\": {\"value\": \"RECHNUNG\"}, \"severalDocuments\": {\"value\": \"no\"}}}"
        }) {
            assertThatThrownBy(() -> Gate.decide(json.readTree(malformed), false))
                    .isInstanceOf(NoUseTryingAgain.class);
        }
    }

    // The real model's answers: the invoices pass, the delivery note and the two others do not.
    @Test
    void decidesTheSampleDocuments() throws IOException {
        var recorded = Path.of("src/main/resources/analysis/recorded/call-a-v" + DocumentReading.VERSION);
        try (Stream<Path> recordings = Files.list(recorded)) {
            var results = recordings
                    .map(recording -> {
                        try {
                            return Gate.decide(json.readTree(Files.readString(recording)), false);
                        } catch (IOException e) {
                            throw new UncheckedIOException(e);
                        }
                    })
                    .toList();

            // Every invoice of tools/sample-documents, the train ticket and the receipt among them, and the three that
            // are none: the delivery note, the newsletter and the large scan.
            assertThat(results).hasSize(33);
            assertThat(results).filteredOn(Result.INVOICE::equals).hasSize(30);
            assertThat(results).filteredOn(Result.NOT_AN_INVOICE::equals).hasSize(3);
        }
    }

    /** As the worker asks: by the step's own output and what its description declares. */
    private boolean endsTheRun(JsonNode read) {
        var output = json.valueToTree(gate.run(new StepContext(null, null, null, Map.of("read", read))));
        return gate.description().endsRunWith(output);
    }

    private JsonNode read(String kind, boolean several) {
        return json.readTree("""
                {"document": {"kind": {"value": "%s", "confidence": 100},
                              "severalDocuments": {"value": %s, "confidence": 100}}}""".formatted(kind, several));
    }

    // ADR 0048: a person's decision lets a document through that the gate would stop, but not a file of several.
    @Test
    void aPersonsDecisionLetsThroughWhatTheGateWouldStopButNotAFileOfSeveral() {
        assertThat(Gate.decide(read("LIEFERSCHEIN", false), true)).isEqualTo(Result.INVOICE);
        assertThat(Gate.decide(read("RECHNUNG", true), true)).isEqualTo(Result.SEVERAL_DOCUMENTS);
    }
}
