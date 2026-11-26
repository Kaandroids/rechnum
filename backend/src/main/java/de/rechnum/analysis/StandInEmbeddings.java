package de.rechnum.analysis;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Locale;

/**
 * Stands in for the embedding model locally, in tests and in CI (ADR 0054), as {@link RecordedModel} does for the
 * model: nothing is sent and nothing is paid. A text's vector is made of its letter trigrams, so the same text always
 * gets the same vector and texts that share words come close; texts alike only in meaning, such as "Toner" and
 * "Bürobedarf", do not, which only the real model finds.
 */
final class StandInEmbeddings implements TextEmbeddings {

    static final String NAME = "stand-in";

    @Override
    public String name() {
        return NAME;
    }

    @Override
    public Embedded embed(List<String> texts) {
        if (texts.isEmpty() || texts.size() > Embedding.MOST_PER_CALL) {
            throw new IllegalArgumentException(
                    "Between 1 and " + Embedding.MOST_PER_CALL + " texts, not " + texts.size());
        }
        return new Embedded(texts.stream().map(StandInEmbeddings::vector).toList(), NAME, "none", 0, Duration.ZERO);
    }

    static float[] vector(String text) {
        var vector = new float[Embedding.DIMENSIONS];
        var padded = " " + text.toLowerCase(Locale.ROOT) + " ";
        for (var start = 0; start + 3 <= padded.length(); start++) {
            // Its own hash, not String.hashCode: the same trigram falls on the same number in every version of Java.
            var hash = fnv(padded.substring(start, start + 3));
            vector[Math.floorMod(hash, Embedding.DIMENSIONS)] += (hash & (1 << 30)) == 0 ? 1 : -1;
        }
        var norm = 0.0;
        for (var value : vector) {
            norm += value * value;
        }
        if (norm == 0) {
            vector[0] = 1;
            return vector;
        }
        var length = (float) Math.sqrt(norm);
        for (var index = 0; index < vector.length; index++) {
            vector[index] /= length;
        }
        return vector;
    }

    private static int fnv(String trigram) {
        var hash = 0x811c9dc5;
        for (var b : trigram.getBytes(StandardCharsets.UTF_8)) {
            hash = (hash ^ (b & 0xff)) * 0x01000193;
        }
        return hash;
    }
}
