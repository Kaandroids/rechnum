package de.rechnum.analysis;

import java.time.Duration;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * The vectors of one call, with what the call took: what it is paid by and followed with afterwards.
 *
 * @param vectors one for each text, in their order, each {@link Embedding#DIMENSIONS} long once checked
 * @param model the model that made them; vectors of different models are never compared (ADR 0054)
 * @param location where the provider processed the call, such as {@code eu}
 * @param inputTokens as the provider counted them; null where it did not say, which is not free
 */
record Embedded(
        List<float[]> vectors,
        String model,
        String location,
        @Nullable Integer inputTokens,
        Duration took) {}
