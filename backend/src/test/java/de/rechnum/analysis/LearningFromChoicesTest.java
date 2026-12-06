package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.List;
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
 * Learning (ADR 0053): an account a person chose for a position joins the candidates of a similar position of the same
 * counterparty's later invoice, marked as the earlier choice, never one the chart in use does not use.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class LearningFromChoicesTest {

    // Two invoices of the same supplier, Kaiser Bürobedarf GmbH, each with copy paper as its first position.
    private static final String EARLIER = "Kaiser_RE-2026-11-4820_Skonto.pdf";
    private static final String LATER = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private Member accountant;
    private UUID organization;
    private UUID earlier;
    private UUID later;

    @BeforeEach
    void analysed() throws IOException {
        fixtures = new DocumentFixtures(mvc, superuser);
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
        earlier = upload(EARLIER);
        later = upload(LATER);
    }

    @Test
    void anAccountAPersonChoseJoinsTheCandidatesOfASimilarPositionOfTheSameSupplier() {
        choose(earlier, "4980");
        alike();

        assignAgain(later);

        assertThat(sources(later, "4980")).containsExactly("EARLIER");
    }

    // A small business deducts no input tax (§ 19 UStG, ADR 0066): an automatic account, which claims it by itself, is
    // not offered to it again, though a person chose it before (#539).
    @Test
    void anAutomaticAccountIsNotOfferedAgainToASmallBusiness() {
        choose(earlier, "3400");
        alike();
        assignAgain(later);
        assertThat(sources(later, "3400")).containsExactly("EARLIER");

        superuser.sql("""
                        insert into organization_tax_ids (tenant_id, small_business) values (?, true)
                        on conflict (tenant_id) do update set small_business = true""").param(organization).update();
        assignAgain(later);

        assertThat(sources(later, "3400")).isEmpty();
        assertThat(earlierOnes(later)).isEmpty();
    }

    // The analysis's own proposals, checked without a change, teach nothing.
    @Test
    void anAccountTheAnalysisChoseTeachesNothing() {
        alike();

        assignAgain(later);

        assertThat(earlierOnes(later)).isEmpty();
    }

    @Test
    void aPositionNotAlikeEnoughOrOfAnotherSupplierLearnsNothing() {
        choose(earlier, "4980");
        assignAgain(later);
        // The stand-in vectors of two descriptions in other words are not alike enough.
        assertThat(earlierOnes(later)).isEmpty();

        alike();
        superuser.sql("""
                        update invoice_fields set value = 'DE999999999', printed = 'DE999999999'
                        where field = 'sender.vatId' and invoice_id = ?""").param(invoiceId(earlier)).update();
        assignAgain(later);
        assertThat(earlierOnes(later)).isEmpty();
    }

    // A person may choose an account of a category no invoice searches: it has no vector, and learning offers it all
    // the same.
    @Test
    void anAccountNoSearchFindsIsOfferedAgainToo() {
        choose(earlier, "0005");
        alike();

        assignAgain(later);

        assertThat(sources(later, "0005")).containsExactly("EARLIER");
    }

    // Without a VAT ID on either, the same name, whatever its case and spacing, is the same supplier.
    @Test
    void theSameNameWrittenOtherwiseIsTheSameSupplier() {
        choose(earlier, "4980");
        alike();
        superuser
                .sql("delete from invoice_fields where field = 'sender.vatId' and invoice_id in (?, ?)")
                .params(invoiceId(earlier), invoiceId(later))
                .update();
        superuser.sql("""
                        update invoice_fields set value = E'  KAISER   Bürobedarf GmbH\n'
                        where field = 'sender.name' and invoice_id = ?""").param(invoiceId(earlier)).update();

        assignAgain(later);

        assertThat(sources(later, "4980")).containsExactly("EARLIER");
    }

    // An account the organization marked as not used is never a candidate, also not as an earlier choice.
    @Test
    void anAccountNoLongerUsedIsNotOfferedAgain() {
        choose(earlier, "4980");
        alike();
        var owner = fixtures.member(accountant.organizationId(), "OWNER");
        var copy = json.readTree(mvc.post()
                        .uri("/api/organizations/current/charts/copies")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromStandard\": \"SKR03\", \"name\": \"Unser Rahmen\"}")
                        .with(owner.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get("id")
                .asString();
        assertThat(mvc.put()
                        .uri("/api/organizations/current/charts/copies/{copy}/accounts/4980/unused", copy)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"unused\": true}")
                        .with(owner.accessToken()))
                .hasStatusOk();
        assertThat(mvc.put()
                        .uri("/api/organizations/current/settings/chart")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"copy\": \"" + copy + "\"}")
                        .with(owner.accessToken()))
                .hasStatusOk();

        assignAgain(later);

        assertThat(sources(later, "4980")).doesNotContain("EARLIER");
    }

    private UUID upload(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return document;
    }

    // A person chooses the account of the first position.
    private void choose(UUID document, String account) {
        assertThat(mvc.put()
                        .uri("/api/organizations/current/invoices/{id}/positions/0/account", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"account\": \"" + account + "\", \"bookingKey\": \"401\"}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    // The earlier invoice's first position described as the later's, as the real model would see copy paper twice:
    // the stand-in vectors know only shared words.
    private void alike() {
        superuser
                .sql("""
                        update position_description_vectors e
                        set embedding = (select l.embedding from position_description_vectors l
                                         where l.document_id = ? and l.text_hash = ?)
                        where e.document_id = ? and e.text_hash = (
                            select a.description_hash from invoice_position_accounts a
                            where a.invoice_id = ? and a.place = 0)""")
                .params(later, firstHash(later), earlier, invoiceId(earlier))
                .update();
    }

    // As an invoice recorded before its assignment ran: a change queues its first, which the worker takes.
    private void assignAgain(UUID document) {
        superuser
                .sql("delete from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                .param(document)
                .update();
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"payment.reference\": \"Lernen " + UUID.randomUUID() + "\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
        // The choice with an earlier account has no recorded answer: the run may end there; its candidates stand.
        worker.work();
    }

    private List<String> sources(UUID document, String account) {
        return candidates(document)
                .valueStream()
                .filter(candidate -> candidate.get("number").asString().equals(account))
                .map(candidate -> candidate.get("source").asString())
                .toList();
    }

    private List<String> earlierOnes(UUID document) {
        return candidates(document)
                .valueStream()
                .filter(candidate -> candidate.get("source").asString().equals("EARLIER"))
                .map(candidate -> candidate.get("number").asString())
                .toList();
    }

    // The first position's candidates, as the last assignment found them.
    private JsonNode candidates(UUID document) {
        return output(document, "candidates")
                .at("/positions")
                .valueStream()
                .filter(position -> position.get("place").asInt() == 0)
                .findFirst()
                .orElseThrow()
                .get("candidates");
    }

    private String firstHash(UUID document) {
        return output(document, "embed")
                .at("/positions")
                .valueStream()
                .filter(position -> position.get("place").asInt() == 0)
                .findFirst()
                .orElseThrow()
                .get("textHash")
                .asString();
    }

    private JsonNode output(UUID document, String step) {
        return json.readTree(
                superuser.sql("""
                        select s.output::text from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? and r.pipeline = 'ACCOUNTS' and s.step = ? and s.status = 'DONE'
                        order by r.created_at desc, r.id desc limit 1""").params(document, step).query(String.class).single());
    }

    private UUID invoiceId(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }
}
