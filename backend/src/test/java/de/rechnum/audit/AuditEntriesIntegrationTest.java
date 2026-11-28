package de.rechnum.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.audit.AuditEntries.Filter;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.AopTestUtils;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class AuditEntriesIntegrationTest {

    @Autowired
    private AuditEntries entries;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private Superuser superuser;

    // Each export is held in memory while it is built, so an instance builds only a few at once (ADR 0028).
    @Test
    void refusesAnExportWhileTheInstanceBuildsAsManyAsItMay() {
        var organization = superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
        var actor = superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("exporter-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
        // The bean is a transactional proxy; the permits are on the object behind it.
        var exports = AopTestUtils.<AuditEntries>getTargetObject(entries).exports;
        var building = exports.drainPermits();
        try {
            assertThatThrownBy(() -> export(organization, actor))
                    .isInstanceOfSatisfying(ExportBusyException.class, busy -> {
                        assertThat(busy.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                        assertThat(busy.getHeaders().getFirst(HttpHeaders.RETRY_AFTER))
                                .isNotNull();
                    });
        } finally {
            exports.release(building);
        }

        assertThat(export(organization, actor).head()).isNull();
        assertThat(exports.availablePermits()).isEqualTo(building);
    }

    private AuditEntries.Export export(UUID organization, UUID actor) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(
                organization,
                () -> entries.export(organization, new Filter(List.of(), null, null, null), actor, "OWNER")));
    }
}
