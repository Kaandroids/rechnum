# 0034. Locking document originals only at release

- Status: Accepted
- Date: 2026-11-16

## Context

ADR 0030 kept every document from its arrival: an `Unlocked` retention on arrival, ending eight years after the year of arrival, then a `Locked` one at release, counted from the voucher's own year. Building the storage (#258) showed what that takes. Cloud Storage lets nobody delete an object under a retention, nor shorten one, without the permission to override an unlocked retention (`storage.objects.overrideUnlockedRetention`). Deleting from the trash (ADR 0031) and setting an earlier end at release, for a voucher older than its upload, both need it. With that permission on the backend's account, only the backend's own checks would protect the documents that are not released yet, which the retention on arrival was meant to do. The product owner decided that only released documents are locked, and that the period counts from the year of upload.

## Decision

- **No retention on arrival.** Until it is released, a document can be discarded to the trash and deleted from there (ADR 0031); nothing else in rechnum deletes it.
- **Locked at release, from the year of upload.** The release sets a `Locked` retention until the start of 1 January, German time, after the eighth year following the year the document was uploaded (§ 147 AO). Nobody can lift or shorten it after that, rechnum included. A voucher exists before it is uploaded, so counting from the upload never ends a period earlier than the law asks; a voucher uploaded years late is kept longer than it needs to be.
- **A retention is never shortened or lifted.** The backend's service account may create, read and delete objects without a retention and set a retention; it never gets the permission to override one.
- **Soft delete as a safety net.** The bucket keeps deleted objects for 30 days (Cloud Storage soft delete), so a document deleted by a fault in rechnum's code (the deletion from the trash, the cleanup of files without a row, the yearly deletion), by a mistake of the people running it or by an attacker can be restored by operations within that time. People using rechnum cannot restore it: for them, deleting from the trash stays final.
- **The order of a document's arrival** is shorter: the file is stored first, then its row, audit entry and state are committed together. A file without a committed row is removed after an hour. There is no retention to set on arrival, so nothing has to be retried.

## Consequences

- Changes ADR 0030: the retention on arrival, its provisional period and the job retrying it are gone; released documents are locked as before, but from the year of upload.
- Documents not released yet are protected by rechnum's code, the audit entry of every deletion and the 30 days of soft delete; released ones by a lock nobody can lift.
- Old vouchers uploaded late are kept up to their upload year plus eight, which the legal review (#104) is asked to confirm, as are the 30 days during which a deleted document can still be restored, also after an erasure under GDPR Art. 17.
- Soft delete and the service account's permissions are set up with the bucket at go-live.
