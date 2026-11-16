package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;

// The rules the database keeps for documents (ADR 0031), whatever code writes them.
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DocumentsTableTest {

    private static final String SHA256 = "9f2c41e8".repeat(8);

    @Autowired
    private Superuser superuser;

    @Test
    void aDuplicateIsAlwaysOneOfTheSameOrganizationsDocuments() {
        var muster = organization();
        var mueller = organization();
        var original = document(muster, "RECEIVED", null);

        assertThatCode(() -> insert(muster, "NEEDS_ATTENTION", original, null)).doesNotThrowAnyException();
        assertThatThrownBy(() -> insert(mueller, "NEEDS_ATTENTION", original, null))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aDocumentIsInTheTrashExactlyWhenItWasDiscarded() {
        var organization = organization();

        assertThatThrownBy(() -> insert(organization, "DISCARDED", null, null))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(organization, "RECEIVED", null, "2026-11-16T10:00:00Z"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatCode(() -> insert(organization, "DISCARDED", null, "2026-11-16T10:00:00Z"))
                .doesNotThrowAnyException();
    }

    @Test
    void onlyKnownStatesAndRealHashesAreStored() {
        var organization = organization();

        assertThatThrownBy(() -> insert(organization, "RELEASED", null, null))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> superuser.sql("""
                                insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                                    retention_ends_at, state)
                                values (?, 'RE-4711.pdf', 182000, 'not a hash', now(), now() + interval '9 years',
                                    'RECEIVED')""").param(organization).update())
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private UUID document(UUID organization, String state, UUID duplicateOf) {
        return superuser
                .sql("""
                        insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state, duplicate_of)
                        values (?, 'RE-4711.pdf', 182000, ?, now(), now() + interval '9 years', ?, ?)
                        returning id""")
                .params(organization, SHA256, state, duplicateOf)
                .query(UUID.class)
                .single();
    }

    private void insert(UUID organization, String state, UUID duplicateOf, String discardedAt) {
        superuser
                .sql("""
                        insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state, duplicate_of, discarded_at)
                        values (?, 'RE-4711.pdf', 182000, ?, now(), now() + interval '9 years', ?, ?,
                            cast(? as timestamptz))""")
                .params(organization, SHA256, state, duplicateOf, discardedAt)
                .update();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }
}
