package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.web.servlet.assertj.MockMvcTester;

/**
 * The invoices judged before ADR 0062 follow its rule (V50): what the migration does to them, run again on invoices set
 * back as the old rule left them. Only its updates, as the superuser, who passes row-level security as the migration's
 * owner does with it lifted.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class StoppingFindingsMigrationTest {

    private static final String SOUND = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";
    private static final String WRONG_SUM = "Kaiser_RE-2026-11-4833_Rechenfehler.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    private DocumentFixtures fixtures;
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        superuser.sql("delete from analysis_queue").update();
        accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
    }

    // One held only by information is analysed and its accounts are queued; one with a stopping doubt keeps it, and
    // only it.
    @Test
    void onlyStoppingDoubtsHoldAnInvoiceJudgedBefore() throws IOException {
        var informed = analysed(SOUND);
        var stopped = analysed(WRONG_SUM);
        // As the old rule left them: action needed for a value below the minimum, the accounts waiting.
        superuser.sql("""
                        update invoices set status = 'ACTION_NEEDED', open_doubts = '[
                            {"field": "identity.orderNumber", "doubt": "LOW_CONFIDENCE"},
                            {"field": "payment.iban", "doubt": "IBAN_CHECK_DIGITS"}]'
                        where document_id = ?""").param(informed).update();
        superuser
                .sql("delete from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                .param(informed)
                .update();
        superuser.sql("""
                        update invoices set open_doubts = open_doubts
                            || '[{"field": "sender.vatId", "doubt": "VAT_ID_CHECK_DIGIT"}]'
                        where document_id = ?""").param(stopped).update();
        var stopping =
                openDoubts(stopped).replace(", {\"doubt\": \"VAT_ID_CHECK_DIGIT\", \"field\": \"sender.vatId\"}", "");

        migrate();

        assertThat(status(informed)).isEqualTo("ANALYSED");
        assertThat(openDoubts(informed)).isEqualTo("[]");
        assertThat(superuser.sql("""
                                select r.status from analysis_runs r join analysis_queue q on q.run_id = r.id
                                where r.document_id = ? and r.pipeline = 'ACCOUNTS'""").param(informed).query(String.class).list())
                .containsExactly("QUEUED");
        assertThat(status(stopped)).isEqualTo("ACTION_NEEDED");
        assertThat(openDoubts(stopped)).isEqualTo(stopping).contains("NET_AND_TAX_ARE_NOT_GROSS");
        assertThat(superuser
                        .sql("select count(*) from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                        .param(stopped)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    // V49 kept no open doubts for a checked invoice: an empty list there says nothing, and it stays as it is.
    @Test
    void aCheckedInvoiceIsLeftAsItIs() throws IOException {
        var checked = analysed(SOUND);
        superuser.sql("""
                        update invoices set status = 'ACTION_NEEDED', open_doubts = '[]', checked_at = now(),
                            checked_by = gen_random_uuid()
                        where document_id = ?""").param(checked).update();

        migrate();

        assertThat(status(checked)).isEqualTo("ACTION_NEEDED");
    }

    // The migration's updates, between lifting row-level security and restoring it.
    private void migrate() throws IOException {
        var migration = new ClassPathResource("db/migration/V50__only_certain_findings_stop_an_invoice.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        var updates = migration.substring(
                migration.indexOf("update invoices\n"), migration.indexOf("alter table documents force"));
        for (var statement : updates.split(";\n")) {
            if (!statement.isBlank()) {
                superuser.sql(statement).update();
            }
        }
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return document;
    }

    private String status(UUID document) {
        return superuser
                .sql("select status from invoices where document_id = ?")
                .param(document)
                .query(String.class)
                .single();
    }

    private String openDoubts(UUID document) {
        return superuser
                .sql("select open_doubts::text from invoices where document_id = ?")
                .param(document)
                .query(String.class)
                .single();
    }
}
