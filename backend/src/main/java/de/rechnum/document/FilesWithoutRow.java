package de.rechnum.document;

import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Removes the files of documents that have no row (ADR 0030): a file is stored before its row is committed, and deleted
 * after its row is, so a failure in between leaves a file nobody knows of. Such a file is never shown to anyone, but it
 * may hold personal data the organization was told is gone (GDPR Art. 17).
 */
@Component
class FilesWithoutRow {

    private static final Logger log = LoggerFactory.getLogger(FilesWithoutRow.class);

    // An upload commits its row within moments of storing its file; an hour leaves every upload in progress alone.
    static final Duration GRACE = Duration.ofHours(1);

    private static final int PAGE = 1_000;

    private final DocumentFiles files;
    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final Clock clock;

    FilesWithoutRow(
            DocumentFiles files,
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction,
            Clock clock) {
        this.files = files;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
        this.clock = clock;
    }

    // In production Cloud Run may have no instance up at the hour, so Cloud Scheduler will trigger it too (#294).
    @Scheduled(initialDelayString = "PT5M", fixedDelayString = "PT1H")
    void scheduled() {
        removeStoredBefore(clock.instant().minus(GRACE));
    }

    /** @return how many files were removed, or -1 when another instance is already at it */
    int removeStoredBefore(Instant before) {
        var removed = transaction.execute(status -> {
            // One instance at a time; the lock ends with the transaction.
            var mine = jdbc.sql("select pg_try_advisory_xact_lock(hashtextextended('document-files-without-row', 0))")
                    .query(Boolean.class)
                    .single();
            if (!mine) {
                return -1;
            }
            var count = new int[1];
            files.forEachPage(PAGE, page -> {
                var old = page.stream()
                        .filter(file -> file.storedAt().isBefore(before))
                        .toList();
                for (var file : withoutRow(old)) {
                    try {
                        files.delete(file);
                        count[0]++;
                        // Ids only: the file's name is the customer's.
                        log.info(
                                "Removed the file of document {} of organization {}, which has no row",
                                file.documentId(),
                                file.organizationId());
                    } catch (RuntimeException e) {
                        log.error(
                                "Could not remove the file of document {} of organization {}",
                                file.documentId(),
                                file.organizationId(),
                                e);
                    }
                }
            });
            return count[0];
        });
        return removed == null ? 0 : removed;
    }

    // Asked per organization, in that organization: the files carry their organization in their name.
    private List<DocumentFiles.StoredFile.Ref> withoutRow(List<DocumentFiles.StoredFile.Ref> files) {
        var byOrganization =
                files.stream().collect(Collectors.groupingBy(DocumentFiles.StoredFile.Ref::organizationId));
        return byOrganization.entrySet().stream()
                .flatMap(organization -> {
                    var ids = organization.getValue().stream()
                            .map(DocumentFiles.StoredFile.Ref::documentId)
                            .toList();
                    var known = new HashSet<>(rowLevelSecurity.inTenant(
                            organization.getKey(),
                            () -> jdbc.sql("select id from documents where id = any(?)")
                                    .param(ids.toArray(UUID[]::new))
                                    .query(UUID.class)
                                    .list()));
                    return organization.getValue().stream().filter(file -> !known.contains(file.documentId()));
                })
                .toList();
    }
}
