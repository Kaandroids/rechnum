package de.rechnum.analysis;

import java.nio.charset.StandardCharsets;

/** How rechnum keeps a vector in PostgreSQL and finds it again (ADR 0054). */
final class Vectors {

    private Vectors() {}

    /** As pgvector reads a vector from text: {@code [0.1,0.2,…]}, cast to {@code vector} in the statement. */
    static String literal(float[] vector) {
        var text = new StringBuilder(vector.length * 12).append('[');
        for (var index = 0; index < vector.length; index++) {
            if (index > 0) {
                text.append(',');
            }
            text.append(vector[index]);
        }
        return text.append(']').toString();
    }

    /** What a vector is kept and found by: the hash of the text it was made of, so the same text is embedded once. */
    static String hash(String text) {
        return RecordedModel.sha256(text.getBytes(StandardCharsets.UTF_8));
    }
}
