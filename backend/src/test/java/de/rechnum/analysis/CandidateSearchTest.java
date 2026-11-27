package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.chart.StandardCharts;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.HashMap;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The candidate accounts of an invoice's positions (ADR 0053, 0054): ten for each, seven of its category and three of
 * the others the invoice offers, never one booked by rules or one the copy in use does not use; and every vector made
 * once for its text.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class CandidateSearchTest {

    private static final String INVOICE = "Kaiser_RE-2026-11-4820_Skonto.pdf";
    private static final String CHARTS = "/api/organizations/current/charts";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    @Autowired
    private StandardCharts standards;

    private DocumentFixtures fixtures;
    private Member owner;
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        superuser.sql("delete from analysis_queue").update();
        var organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    @Test
    void eachPositionGetsSevenOfItsCategoryAndThreeOfTheOthersTheInvoiceOffers() throws IOException {
        var document = analysed();

        var categories = new HashMap<String, String>();
        standards.skr03().accounts().forEach(account -> categories.put(account.number(), account.category()));
        var described = output(document, "describe").get("positions");
        var found = output(document, "candidates").get("positions");
        assertThat(found).hasSize(described.size());
        for (var index = 0; index < found.size(); index++) {
            var position = found.get(index);
            var category = described
                    .valueStream()
                    .filter(each -> each.get("place").equals(position.get("place")))
                    .findFirst()
                    .orElseThrow()
                    .get("category")
                    .asString();
            var candidates = position.get("candidates");
            assertThat(candidates).hasSize(CandidateSearch.CANDIDATES);
            for (var candidate : candidates) {
                var number = candidate.get("number").asString();
                if (candidate.get("source").asString().equals("CATEGORY")) {
                    assertThat(categories.get(number)).isEqualTo(category);
                } else {
                    // Another category an incoming invoice offers: never revenue, never one booked by rules.
                    assertThat(categories.get(number))
                            .isNotEqualTo(category)
                            .isIn("EXPENSE", "FIXED_ASSET", "OTHER_BALANCE");
                }
            }
            assertThat(candidates
                            .valueStream()
                            .filter(each -> each.get("source").asString().equals("CATEGORY")))
                    .hasSize(CandidateSearch.OF_THE_CATEGORY);
            // Nearest first, within each part.
            assertThat(candidates.get(0).get("similarity").asDouble())
                    .isGreaterThanOrEqualTo(candidates.get(6).get("similarity").asDouble());
        }
    }

    // The standard's accounts are embedded once for their texts, the descriptions once for the organization: a run
    // started again asks for no vector it has.
    @Test
    void everyVectorIsMadeOnceForItsText() throws IOException {
        var document = analysed();
        var accounts = standards.skr03().accounts().size();
        assertThat(standardVectors()).isEqualTo(accounts);
        var calls = embeddingCalls();

        change(document, "{\"values\": {\"sender.name\": \"Kaiser Bürobedarf AG\"}}");
        worker.work();

        assertThat(output(document, "candidates").get("positions")).isNotEmpty();
        assertThat(standardVectors()).isEqualTo(accounts);
        assertThat(embeddingCalls()).isEqualTo(calls);
    }

    // The copy in use decides: an account it does not use is never a candidate, one it changed is found by its own
    // text.
    @Test
    void theCopyInUseDecidesWhatIsACandidateAndByWhichText() throws IOException {
        var document = analysed();
        var position = output(document, "candidates").get("positions").get(0);
        var dropped = position.at("/candidates/0/number").asString();
        var description = output(document, "describe")
                .get("positions")
                .valueStream()
                .filter(each -> each.get("place").equals(position.get("place")))
                .findFirst()
                .orElseThrow();
        var copy = copy();
        assertThat(put(CHARTS + "/copies/" + copy + "/accounts/" + dropped + "/unused", "{\"unused\": true}"))
                .isTrue();
        // A standard account of the position's category, far from it until the copy gives it the description's words.
        var renamed = standards.skr03().accounts().stream()
                .filter(account ->
                        account.category().equals(description.get("category").asString()))
                .filter(account -> position.get("candidates")
                        .valueStream()
                        .noneMatch(each -> each.get("number").asString().equals(account.number())))
                .findFirst()
                .orElseThrow()
                .number();
        assertThat(put(
                        CHARTS + "/copies/" + copy + "/accounts/" + renamed,
                        json.writeValueAsString(java.util.Map.of(
                                "name",
                                description.get("description").asString(),
                                "category",
                                description.get("category").asString(),
                                "description",
                                description.get("description").asString(),
                                "fitsFor",
                                java.util.List.of(),
                                "notFor",
                                java.util.List.of()))))
                .isTrue();
        assertThat(put("/api/organizations/current/settings/chart", "{\"copy\": \"" + copy + "\"}"))
                .isTrue();

        change(document, "{\"values\": {\"sender.name\": \"Kaiser Bürobedarf AG\"}}");
        worker.work();

        var again = output(document, "candidates")
                .get("positions")
                .valueStream()
                .filter(each -> each.get("place").equals(position.get("place")))
                .findFirst()
                .orElseThrow()
                .get("candidates");
        assertThat(again.valueStream().map(each -> each.get("number").asString()))
                .doesNotContain(dropped)
                .startsWith(renamed);
    }

    private UUID analysed() throws IOException {
        var document = fixtures.upload(
                accountant, INVOICE, new ClassPathResource("analysis/samples/" + INVOICE).getContentAsByteArray());
        worker.work();
        return document;
    }

    private UUID copy() {
        var created = mvc.post()
                .uri(CHARTS + "/copies")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"fromStandard\": \"SKR03\", \"name\": \"Werkstatt\"}")
                .with(owner.accessToken())
                .exchange();
        assertThat(created.getResponse().getStatus()).isEqualTo(201);
        return UUID.fromString(json.readTree(created.getResponse().getContentAsByteArray())
                .get("id")
                .asString());
    }

    private boolean put(String uri, String body) {
        return mvc.put()
                        .uri(uri)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(owner.accessToken())
                        .exchange()
                        .getResponse()
                        .getStatus()
                == 200;
    }

    private void change(UUID document, String body) {
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    private UUID invoiceId(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private int standardVectors() {
        return superuser
                .sql("select count(*) from standard_account_vectors where version = ? and model = ?")
                .params(standards.skr03().version(), StandInEmbeddings.NAME)
                .query(Integer.class)
                .single();
    }

    private int embeddingCalls() {
        return superuser
                .sql("select count(*) from analysis_embedding_calls")
                .query(Integer.class)
                .single();
    }

    /** What a step of the document's last assignment gave. */
    private JsonNode output(UUID document, String step) {
        return json.readTree(
                superuser.sql("""
                        select s.output from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? and r.pipeline = 'ACCOUNTS' and s.step = ? and s.status = 'DONE'
                        order by r.created_at desc, r.id desc limit 1""").params(document, step).query(String.class).single());
    }
}
