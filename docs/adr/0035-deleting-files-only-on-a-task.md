# 0035. Deleting document files only on a task

- Status: Accepted
- Date: 2026-11-17

## Context

ADR 0030 stores a document's file before its row is committed, and ADR 0031 deletes the file after its row is deleted, so a failure in between leaves a file without a row. ADR 0030 decided that such a file is removed after an hour. The first way to find those files (#264) listed the whole bucket every hour and deleted each file older than an hour for which no row was found. Its review showed what that risks. Anything that hides rows from that query would cost real documents their originals: a database restored from a backup, an instance started against the wrong database, a later change to row-level security, an upload whose transaction is held up for more than an hour. Until release, a file has no retention to stop that (ADR 0034). Listing the bucket also grows with the archive, not with the uploads, and every instance would do it.

## Decision

- **A file is deleted only on a task, never because no row was found for it.** Tasks are rows of `document_file_tasks`, holding ids only and read across organizations by the job, without row-level security.
- **An upload** commits a task for its file before it stores it. The transaction of its row removes the task first and holds it until the commit. A task still there after an hour means the row never came, and the job deletes the file. An upload whose task the job took meanwhile fails instead of committing a row without its file.
- **A deletion from the trash** leaves a task for the file in the transaction that deletes the row, and removes it once the file is deleted. When that fails, the job deletes the file later.
- **The job** runs in the backend every five minutes. It takes the tasks it may do with `for update skip locked`, so it skips the task of an upload still committing, and several instances at once take different tasks. A file it cannot delete keeps its task for the next run. Its log names ids only.
- **Scheduled work** runs in the backend, as Spring scheduled methods. On Cloud Run an instance may not be up when it is due, so in production Cloud Scheduler triggers it too (#294).

## Consequences

- A restored, wrong or hidden database can no longer cause a mass deletion: without tasks, nothing is deleted. A file whose task is lost stays behind, which costs storage, not records.
- An upload writes one more short transaction before it stores its file.
- The yearly deletion (ADR 0017) and retrying retentions not set yet (ADR 0030) can use the same tasks and the same trigger.
