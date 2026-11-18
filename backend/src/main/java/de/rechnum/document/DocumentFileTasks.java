package de.rechnum.document;

import java.time.Duration;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Keeps a document's file in step with its row (ADR 0030). A file is stored before its row is committed, and deleted
 * after its row is, so each of them gets a task first: the work removes the file of an upload whose row was never
 * committed, and the file of a deleted row that could not be deleted at once. A file is removed only on such a task,
 * never because no row was found for it.
 */
@Component
class DocumentFileTasks {

    private static final Logger log = LoggerFactory.getLogger(DocumentFileTasks.class);

    // An upload commits its row within moments of storing its file; an hour leaves every upload in progress alone.
    // One still committing after that finds its task taken and fails, so it never keeps a row without its file.
    static final Duration UPLOAD_GRACE = Duration.ofHours(1);

    private static final int BATCH = 100;

    private final JdbcClient jdbc;
    private final DocumentFiles files;
    private final TransactionTemplate transaction;

    DocumentFileTasks(JdbcClient jdbc, DocumentFiles files, TransactionTemplate transaction) {
        this.jdbc = jdbc;
        this.files = files;
        this.transaction = transaction;
    }

    /** Before its file is stored: committed at once, so a failure from here on leaves the task behind. */
    void uploading(UUID organizationId, UUID documentId) {
        transaction.executeWithoutResult(status -> insert(organizationId, documentId, "UPLOAD"));
    }

    /**
     * In the transaction of the upload's row, first: removes the task, and holds it until the commit, so the work
     * cannot take it meanwhile. Fails if the work already took it, and with it the file.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    void uploaded(UUID documentId) {
        var removed = jdbc.sql("delete from document_file_tasks where document_id = ? and kind = 'UPLOAD'")
                .param(documentId)
                .update();
        if (removed != 1) {
            throw new IllegalStateException(
                    "The upload of document " + documentId + " took too long; its file is gone");
        }
    }

    /** In the transaction that deletes the row: its file is to be deleted, if the deletion after the commit fails. */
    @Transactional(propagation = Propagation.MANDATORY)
    void deleting(UUID organizationId, UUID documentId) {
        insert(organizationId, documentId, "DELETE");
    }

    /** After the file of a deleted row is deleted. */
    void deleted(UUID documentId) {
        transaction.executeWithoutResult(
                status -> jdbc.sql("delete from document_file_tasks where document_id = ? and kind = 'DELETE'")
                        .param(documentId)
                        .update());
    }

    // Cheap: it reads only the tasks left behind, which are few. In production Cloud Run may have no instance up, so
    // Cloud Scheduler will trigger it too (#294).
    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT5M")
    void scheduled() {
        work();
    }

    /**
     * Does the tasks left behind, a batch at a time; several instances at once take different tasks.
     *
     * @return how many tasks were done
     */
    int work() {
        var done = 0;
        int batch;
        do {
            batch = workBatch();
            done += batch;
        } while (batch == BATCH);
        return done;
    }

    private int workBatch() {
        var count = transaction.execute(status -> {
            // Skips the tasks of uploads still committing, which hold theirs locked.
            var tasks = jdbc.sql("""
                            select document_id, organization_id, kind from document_file_tasks
                            where kind = 'DELETE' or created_at < now() - cast(? as interval)
                            order by created_at
                            limit ?
                            for update skip locked""")
                    .params(UPLOAD_GRACE.toSeconds() + " seconds", BATCH)
                    .query((row, number) -> new Task(
                            row.getObject("document_id", UUID.class),
                            row.getObject("organization_id", UUID.class),
                            row.getString("kind")))
                    .list();
            var worked = 0;
            for (var task : tasks) {
                try {
                    files.delete(task.organizationId(), task.documentId());
                } catch (RuntimeException e) {
                    // Left for the next run. Ids only: the file's name is the customer's.
                    log.error("Could not delete the file of document {}", task.documentId(), e);
                    continue;
                }
                jdbc.sql("delete from document_file_tasks where document_id = ?")
                        .param(task.documentId())
                        .update();
                log.info("Deleted the file of document {} ({})", task.documentId(), task.kind());
                worked++;
            }
            return worked;
        });
        return count == null ? 0 : count;
    }

    private void insert(UUID organizationId, UUID documentId, String kind) {
        jdbc.sql("insert into document_file_tasks (document_id, organization_id, kind) values (?, ?, ?)")
                .params(documentId, organizationId, kind)
                .update();
    }

    private record Task(UUID documentId, UUID organizationId, String kind) {}
}
