package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import de.rechnum.audit.AuditEntries;
import de.rechnum.audit.AuditEntries.Entry;
import de.rechnum.identity.Accounts;
import de.rechnum.ratelimit.RateLimiter;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * An entry names what it is about only for a reader who may see invoices and documents themselves (ADR 0059): the log
 * as a whole does not open them (ADR 0024). Every role that reads the log may see documents today, so a reader without
 * that permission, such as an advisor through a mandate later (#194), is built here.
 */
class AuditLogSubjectPermissionTest {

    private static final UUID ORGANIZATION = UUID.randomUUID();
    private static final UUID INVOICE = UUID.randomUUID();

    private final AuditEntries entries = mock(AuditEntries.class);
    private final Accounts accounts = mock(Accounts.class);
    private final CurrentOrganization currentOrganization = mock(CurrentOrganization.class);
    private final AuditSubjects subjects = mock(AuditSubjects.class);
    private final AuditLogController controller = new AuditLogController(
            entries, accounts, currentOrganization, subjects, mock(RateLimiter.class), Clock.systemUTC());

    private final AuditSubjects.Subject kaiser =
            new AuditSubjects.Subject(INVOICE, UUID.randomUUID(), "Kaiser Bürobedarf GmbH", "RE-1", "re-1.pdf");

    @Test
    void namesWhatAnEntryIsAboutForAReaderWhoMaySeeDocuments() {
        readerWith(List.of(Permission.VIEW_AUDIT_LOG, Permission.VIEW_DOCUMENTS));
        when(subjects.name(ORGANIZATION, "invoice", Set.of(INVOICE))).thenReturn(Map.of(INVOICE, kaiser));

        var page = controller.listAuditLog(null, null, null, null, null, 50);

        assertThat(page.entries().getFirst().about()).isEqualTo(kaiser);
    }

    @Test
    void namesNothingForAReaderWhoMayNotSeeDocuments() {
        readerWith(List.of(Permission.VIEW_AUDIT_LOG));

        var page = controller.listAuditLog(null, null, null, null, null, 50);

        assertThat(page.entries().getFirst().about()).isNull();
        verifyNoInteractions(subjects);
    }

    private void readerWith(List<Permission> permissions) {
        var organization = mock(UserOrganization.class);
        when(organization.id()).thenReturn(ORGANIZATION);
        when(organization.permissions()).thenReturn(permissions);
        when(currentOrganization.get()).thenReturn(organization);
        when(accounts.profilesOf(any())).thenReturn(Map.of());
        when(entries.page(eq(ORGANIZATION), any(), any(), anyInt()))
                .thenReturn(List.of(new Entry(
                        1,
                        Instant.parse("2026-11-28T12:00:00Z"),
                        null,
                        null,
                        null,
                        null,
                        null,
                        "invoice.checked",
                        "invoice",
                        INVOICE,
                        null,
                        null,
                        null,
                        null,
                        null,
                        "a".repeat(64))));
    }
}
