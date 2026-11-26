package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.util.List;
import org.junit.jupiter.api.Test;

/** The stand-in for the embedding model: the same vector for the same text, close for texts that share words. */
class StandInEmbeddingsTest {

    private final StandInEmbeddings embeddings = new StandInEmbeddings();

    @Test
    void givesEachTextAVectorOfUnitLength() {
        var embedded = embeddings.embed(Embedding.Task.QUERY, List.of("HP 305A Toner schwarz", ""));

        assertThat(embedded.vectors()).hasSize(2);
        assertThat(embedded.model()).isEqualTo("stand-in");
        for (var vector : embedded.vectors()) {
            assertThat(vector).hasSize(Embedding.DIMENSIONS);
            assertThat(length(vector)).isCloseTo(1.0, within(1e-5));
        }
    }

    @Test
    void theSameTextTheSameVectorAndShareWordsToComeClose() {
        var toner = StandInEmbeddings.vector("HP 305A Toner schwarz");

        assertThat(StandInEmbeddings.vector("HP 305A Toner schwarz")).isEqualTo(toner);
        assertThat(cosine(toner, StandInEmbeddings.vector("Toner schwarz für HP")))
                .isGreaterThan(cosine(toner, StandInEmbeddings.vector("Reisekosten Übernachtung")));
    }

    private static double length(float[] vector) {
        return Math.sqrt(cosine(vector, vector));
    }

    private static double cosine(float[] a, float[] b) {
        var sum = 0.0;
        for (var index = 0; index < a.length; index++) {
            sum += a[index] * b[index];
        }
        return sum;
    }
}
