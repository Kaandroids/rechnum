package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

// The rules the database keeps for documents (ADR 0016, 0031, 0034), whatever code writes them.
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DocumentsTableTest {

    private static final String SHA256 = "9f2c41e8".repeat(8);
    private static final String UPLOADED_IN_2026 = "2026-06-15T10:00:00Z";
    // The start of 1 January 2035 in Germany.
    private static final String END_OF_2034 = "2034-12-31T23:00:00Z";

    @Autowired
    private Superuser superuser;

    // The application's own connection, as rechnum_app with row-level security.
    @Autowired
    private JdbcClient jdbc;

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void aDuplicateIsAlwaysOneOfTheSameOrganizationsDocuments() {
        var muster = organization();
        var mueller = organization();
        var original = insert(muster, "RECEIVED", null);

        assertThatCode(() -> insert(muster, "NEEDS_ATTENTION", original)).doesNotThrowAnyException();
        assertThatThrownBy(() -> insert(mueller, "NEEDS_ATTENTION", original))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aDocumentSaysWhatKindOfFileItIs() {
        var organization = organization();

        assertThatThrownBy(() -> superuser.sql("""
                                insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                                    retention_ends_at, state)
                                values (?, 'RE-4711.pdf', 182000, ?, now(), now() + interval '10 years', 'RECEIVED')""").params(organization, SHA256).update())
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void deletingAnOriginalKeepsItsCopy() {
        var organization = organization();
        var original = insert(organization, "RECEIVED", null);
        var copy = insert(organization, "NEEDS_ATTENTION", original);

        superuser.sql("delete from documents where id = ?").param(original).update();

        assertThat(superuser
                        .sql("select tenant_id, duplicate_of from documents where id = ?")
                        .param(copy)
                        .query((row, number) -> new Object[] {row.getObject(1), row.getObject(2)})
                        .single())
                .containsExactly(organization, null);
    }

    @Test
    void neverKeepsADocumentShorterThanItsPeriodFromTheUploadYearInGermany() {
        var organization = organization();

        assertThatCode(() -> insertUploaded(organization, UPLOADED_IN_2026, END_OF_2034))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> insertUploaded(organization, UPLOADED_IN_2026, "2034-12-31T22:59:59Z"))
                .isInstanceOf(DataIntegrityViolationException.class);
        // Already 2027 in Germany, though still 2026 in UTC: kept a year longer.
        assertThatThrownBy(() -> insertUploaded(organization, "2026-12-31T23:30:00Z", END_OF_2034))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatCode(() -> insertUploaded(organization, "2026-12-31T23:30:00Z", "2035-12-31T23:00:00Z"))
                .doesNotThrowAnyException();
    }

    @Test
    void onlyKnownStatesNamesSizesAndRealHashesAreStored() {
        var organization = organization();

        assertThatThrownBy(() -> insert(organization, "RELEASED", null))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(organization, "", 182_000, SHA256))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(organization, "a".repeat(256) + ".pdf", 182_000, SHA256))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(organization, "RE-4711.pdf", 0, SHA256))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(organization, "RE-4711.pdf", 182_000, "not a hash"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void theApplicationChangesTheWorkOnADocumentButNeverWhatWasRecordedAtReceipt() {
        var organization = organization();
        var document = insert(organization, "NEEDS_ATTENTION", null);
        actAs(organization);

        assertThat(jdbc.sql("update documents set state = 'RECEIVED', discarded_at = now() where id = ?")
                        .param(document)
                        .update())
                .isOne();
        for (var recorded : new String[] {
            "file_name = 'other.pdf'",
            "size_bytes = 1",
            "sha256 = '" + "0".repeat(64) + "'",
            "uploaded_by = null",
            "uploaded_at = now()",
            "retention_ends_at = retention_ends_at + interval '1 year'"
        }) {
            assertThatThrownBy(() -> jdbc.sql("update documents set " + recorded + " where id = ?")
                            .param(document)
                            .update())
                    .as(recorded)
                    .isInstanceOf(DataAccessException.class);
        }
        // Deleted only from the trash (ADR 0031): outside it, the row is not even found for deleting.
        superuser
                .sql("update documents set discarded_at = null where id = ?")
                .param(document)
                .update();
        assertThat(jdbc.sql("delete from documents where id = ?")
                        .param(document)
                        .update())
                .isZero();
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(document)
                .update();
        assertThat(jdbc.sql("delete from documents where id = ?")
                        .param(document)
                        .update())
                .isOne();
    }

    private UUID insert(UUID organization, String state, UUID duplicateOf) {
        return superuser
                .sql("""
                        insert into documents (tenant_id, file_name, kind, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state, duplicate_of)
                        values (?, 'RE-4711.pdf', 'PDF', 182000, ?, cast(? as timestamptz), cast(? as timestamptz), ?, ?)
                        returning id""")
                .params(organization, SHA256, UPLOADED_IN_2026, END_OF_2034, state, duplicateOf)
                .query(UUID.class)
                .single();
    }

    private void insertUploaded(UUID organization, String uploadedAt, String retentionEndsAt) {
        superuser
                .sql("""
                        insert into documents (tenant_id, file_name, kind, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state)
                        values (?, 'RE-4711.pdf', 'PDF', 182000, ?, cast(? as timestamptz), cast(? as timestamptz),
                            'RECEIVED')""")
                .params(organization, SHA256, uploadedAt, retentionEndsAt)
                .update();
    }

    private void insert(UUID organization, String fileName, long size, String sha256) {
        superuser
                .sql("""
                        insert into documents (tenant_id, file_name, kind, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state)
                        values (?, ?, 'PDF', ?, ?, cast(? as timestamptz), cast(? as timestamptz), 'RECEIVED')""")
                .params(organization, fileName, size, sha256, UPLOADED_IN_2026, END_OF_2034)
                .update();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private static void actAs(UUID organization) {
        var accessToken = Jwt.withTokenValue("token")
                .header("alg", "none")
                .subject(UUID.randomUUID().toString())
                .claim("org", organization.toString())
                .build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(accessToken));
    }
}
