package de.rechnum;

import com.google.cloud.storage.BucketInfo;
import com.google.cloud.storage.Storage;

/** The emulated Cloud Storage of the tests (ADR 0030): its bucket, created on first use. */
public final class DocumentStorage {

    public static final String BUCKET = "rechnum-documents";

    private DocumentStorage() {}

    public static void ensureBucket(Storage storage) {
        if (storage.get(BUCKET) == null) {
            storage.create(BucketInfo.of(BUCKET));
        }
    }
}
