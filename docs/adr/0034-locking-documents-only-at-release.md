# 0034. Locking document originals only at release

- Status: Accepted
- Date: 2026-11-16

## Context

ADR 0030 kept every document from its arrival: an `Unlocked` retention on arrival, ending eight years after the year of arrival, then a `Locked` one at release, counted from the voucher's own year. Building the storage (#258) showed what that takes. Cloud Storage lets nobody delete an object under a retention, nor shorten one, without the permission to override an unlocked retention (`storage.objects.overrideUnlockedRetention`). Deleting from the trash (ADR 0031) and setting an earlier end at release, for a voucher older than its upload, both need it. With that permission on the backend's account, only the backend's own checks would protect the documents that are not released yet, which the retention on arrival was meant to do. The product owner decided that only released documents are locked, and that the period counts from the year of upload.

## Decision

- **Every document's period counts from its upload.** It ends at the start of 1 January, German time, after the eighth year following the year the document was uploaded, as the year is in Germany then (§ 147 AO). A voucher exists before it is uploaded, so the period never starts earlier than from the voucher's own year; a voucher uploaded years late is kept longer than it needs to be. Whether a period must run longer still, such as while a tax assessment is open (§ 147 Abs. 3 Satz 5 AO), is for the legal review (#104); a locked retention can always be extended.
- **No retention on arrival.** Until it is released, a person can only delete a document by discarding it and deleting it from the trash (ADR 0031). rechnum's own jobs delete one only as ADR 0017 and 0030 say: a file whose row was never committed, the yearly deletion once its period or the trash's time has ended, and an erasure by the operations role.
- **Locked at release.** The release commits the document as released, then sets a `Locked` retention until the end of its period; nobody can lift or shorten it after that, rechnum included. A released document whose retention is not set yet is retried until it is, so every released document ends up locked. The backend computes the end itself from the upload and refuses to ask for any other, so a wrong date never locks a document for longer than its period.
- **A retention is never shortened or lifted.** The backend's service account may create, read and delete objects without a retention and set a retention; it never gets the permission to override one.
- **Soft delete as a safety net.** The bucket keeps deleted objects for 30 days (Cloud Storage soft delete), so a document deleted by a fault in rechnum's code (the deletion from the trash, the cleanup of files without a row, the yearly deletion), by a mistake of the people running it or by an attacker can be restored by operations within that time. People using rechnum cannot restore it: for them, deleting from the trash stays final.
- **The order of a document's arrival** is shorter: the file is stored first, then its row, audit entry and state are committed together. A file without a committed row is removed after an hour. There is no retention to set on arrival.

## Consequences

- Changes ADR 0030: the retention on arrival and its provisional period are gone, and the retrying of retentions moves to the release; released documents are locked as before, but from the year of upload. Changes ADR 0017 for documents: their period counts from the upload, released or not, and the yearly deletion deletes them when it ends.
- Documents not released yet are protected by rechnum's code, the audit entry of every deletion and the 30 days of soft delete; released ones by a lock nobody can lift. A forgotten invoice that nobody released is no longer kept from deletion by Cloud Storage itself, only by these.
- The backend's credentials could still set an overlong lock on a document; the check of the end date guards against faults, not against an attacker holding those credentials.
- Old vouchers uploaded late are kept up to their upload year plus eight, which the legal review (#104) is asked to confirm, as are the 30 days during which a deleted document can still be restored, also after an erasure under GDPR Art. 17.
- Soft delete and the service account's permissions are set up with the bucket at go-live.
