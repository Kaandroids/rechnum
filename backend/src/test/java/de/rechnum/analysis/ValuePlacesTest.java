package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.TestPdfs.Placed;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ValuePlacesTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void givesEachPrintedValueItsPageAndBox() {
        var pages = pages(TestPdfs.withTexts(
                0,
                List.of(
                        new Placed("Rechnung", 60, 100),
                        new Placed("Rechnungsnummer", 60, 200),
                        new Placed("RE-2026-11-4711", 300, 200),
                        new Placed("Kaiser Bürobedarf GmbH", 60, 60))));

        var places = locate("""
                {"document": {"title": {"text": "Rechnung", "page": 1, "label": null, "confidence": 100}},
                 "identity": {"invoiceNumber": {"text": "RE-2026-11-4711", "page": 1, "label": "Rechnungsnummer",
                                                "confidence": 100},
                              "invoiceDate": null},
                 "sender": {"name": {"text": "Kaiser Bürobedarf GmbH", "page": 1, "label": null, "confidence": 100}},
                 "recipient": {"name": null}}""", pages);

        assertThat(places.at("/identity/invoiceNumber/status").asString()).isEqualTo("FOUND");
        assertThat(places.at("/identity/invoiceNumber/page").asInt()).isOne();
        assertThat(places.at("/identity/invoiceNumber/x").asDouble()).isBetween(0.50, 0.51);
        assertThat(places.at("/identity/invoiceNumber/y").asDouble()).isBetween(0.22, 0.24);
        assertThat(places.at("/identity/invoiceNumber/width").asDouble()).isBetween(0.08, 0.2);
        assertThat(places.at("/identity/invoiceNumber/height").asDouble()).isBetween(0.004, 0.02);
        assertThat(places.at("/document/title/status").asString()).isEqualTo("FOUND");
        assertThat(places.at("/sender/name/status").asString()).isEqualTo("FOUND");
        // Not printed: nothing to find.
        assertThat(places.at("/identity/invoiceDate").isNull()).isTrue();
        assertThat(places.at("/recipient/name").isNull()).isTrue();
    }

    // The evidence against a value the model made up or misread.
    @Test
    void aValueThatIsNotOnTheDocumentIsNotFound() {
        var pages = pages(TestPdfs.withTexts(0, List.of(new Placed("Rechnungsnummer RE-2026-11-4711", 60, 200))));

        var places = locate(field("RE-2026-11-4117", 1, "Rechnungsnummer"), pages);

        assertThat(places.at("/identity/invoiceNumber").toString())
                .isEqualTo(
                        "{\"status\":\"NOT_FOUND\",\"page\":null,\"x\":null,\"y\":null,\"width\":null,\"height\":null}");
    }

    @Test
    void aValueIsFoundOnAnotherPageThanTheModelNamed() {
        var pages = pages(TestPdfs.withPages(List.of("Anschreiben", "Rechnung RE-2026-11-4711")));

        assertThat(locate(field("RE-2026-11-4711", 1, null), pages)
                        .at("/identity/invoiceNumber/page")
                        .asInt())
                .isEqualTo(2);
        assertThat(locate(field("RE-2026-11-4711", 7, null), pages)
                        .at("/identity/invoiceNumber/page")
                        .asInt())
                .isEqualTo(2);
    }

    // The page the model named comes first: the same text may stand on a later page too.
    @Test
    void theNamedPageWinsWhenTheTextStandsOnSeveral() {
        var pages = pages(TestPdfs.withPages(List.of("Seite 1 RE-2026-11-4711", "Seite 2 RE-2026-11-4711")));

        assertThat(locate(field("RE-2026-11-4711", 2, null), pages)
                        .at("/identity/invoiceNumber/page")
                        .asInt())
                .isEqualTo(2);
        assertThat(locate(field("RE-2026-11-4711", 1, null), pages)
                        .at("/identity/invoiceNumber/page")
                        .asInt())
                .isOne();
    }

    // A scan: there is no text to find a value in, which is another thing than a value that is not there. The
    // model's page may be off, so a picture anywhere in the file leaves the question open.
    @Test
    void aValueThatMayStandOnAPictureHasNoTextToBeFoundIn() {
        var scan = pages(TestPdfs.withPages(List.of("", "")));
        var mixed = pages(TestPdfs.withPages(List.of("", "Allgemeine Geschäftsbedingungen")));
        var text = pages(TestPdfs.withPages(List.of("Anschreiben", "Allgemeine Geschäftsbedingungen")));

        assertThat(locate(field("RE-2026-11-4711", 1, null), scan)
                        .at("/identity/invoiceNumber/status")
                        .asString())
                .isEqualTo("NO_TEXT");
        assertThat(locate(field("RE-2026-11-4711", 1, null), mixed)
                        .at("/identity/invoiceNumber/status")
                        .asString())
                .isEqualTo("NO_TEXT");
        assertThat(locate(field("RE-2026-11-4711", 2, null), mixed)
                        .at("/identity/invoiceNumber/status")
                        .asString())
                .isEqualTo("NO_TEXT");
        // Every page carries text and none holds it: not found.
        assertThat(locate(field("RE-2026-11-4711", 2, null), text)
                        .at("/identity/invoiceNumber/status")
                        .asString())
                .isEqualTo("NOT_FOUND");
        // What is found on the page with text is found, whatever the other page is.
        assertThat(locate(field("Geschäftsbedingungen", 1, null), mixed)
                        .at("/identity/invoiceNumber/page")
                        .asInt())
                .isEqualTo(2);
    }

    // As the normalisation takes it: a value without text is not printed, and there is nothing to find.
    @Test
    void aValueWithoutTextIsNotPrinted() {
        var pages = pages(TestPdfs.withPages(List.of("Rechnung")));

        assertThat(locate(field("", 1, null), pages)
                        .at("/identity/invoiceNumber")
                        .isNull())
                .isTrue();
        assertThat(locate(field("  ", 1, null), pages)
                        .at("/identity/invoiceNumber")
                        .isNull())
                .isTrue();
    }

    // The same input fails the same way: not tried again.
    @Test
    void anInputThatIsNotBuiltAsCallAGivesItIsNotTriedAgain() {
        var pages = pages(TestPdfs.withPages(List.of("Rechnung")));

        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> ValuePlaces.locate(json.readTree("{\"document\": {}}"), json.readTree("{}"), pages))
                .isInstanceOf(NoUseTryingAgain.class);
    }

    // The real model's answer for a sample invoice, and the invoice itself: everything it reported is printed there.
    @Test
    void everythingTheModelReadOnTheSampleInvoiceIsFoundOnIt() throws IOException {
        var invoice = new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                .getContentAsByteArray();
        var read = Files.readString(
                Path.of("src/main/resources/analysis/recorded/call-a-v1/" + RecordedModel.sha256(invoice) + ".json"));

        var places = locate(read, pages(invoice));

        assertThat(places.findValues("status"))
                .hasSizeGreaterThan(10)
                .allMatch(status -> status.asString().equals("FOUND"));
        assertThat(places.findValues("page")).allMatch(page -> page.asInt() == 1);
        // The number stands to the right of its label, on the same line.
        var number = places.at("/identity/invoiceNumber");
        var date = places.at("/identity/invoiceDate");
        assertThat(number.get("x").asDouble()).isGreaterThan(0.5);
        assertThat(date.get("y").asDouble()).isGreaterThan(number.get("y").asDouble());
        for (var place : places.findParents("status")) {
            assertThat(place.get("x").asDouble() + place.get("width").asDouble())
                    .isBetween(0.0, 1.0);
            assertThat(place.get("y").asDouble() + place.get("height").asDouble())
                    .isBetween(0.0, 1.0);
        }
    }

    private String field(String text, int page, String label) {
        return json.createObjectNode()
                .set(
                        "identity",
                        json.createObjectNode()
                                .set(
                                        "invoiceNumber",
                                        json.createObjectNode()
                                                .put("text", text)
                                                .put("page", page)
                                                .put("label", label)
                                                .put("confidence", 100)))
                .toString()
                .replaceFirst("\\{", "{\"document\": {\"title\": null}, \"sender\": {}, \"recipient\": {}, ");
    }

    private JsonNode locate(String read, List<PageText> pages) {
        return json.valueToTree(ValuePlaces.locate(json.readTree(read), json.readTree("{}"), pages));
    }

    private static List<PageText> pages(byte[] file) {
        return PageText.of(file, Duration.ofSeconds(30));
    }
}
