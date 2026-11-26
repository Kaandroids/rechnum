package de.rechnum.analysis;

import java.time.Duration;
import java.util.List;

/**
 * The vectors of one call, with what the call took: what it is paid by and followed with afterwards.
 *
 * @param vectors one for each text, in their order, each {@link Embedding#DIMENSIONS} long
 * @param model the model that made them; vectors of different models are never compared (ADR 0054)
 * @param location where the provider processed the call, such as {@code eu}
 */
record Embedded(List<float[]> vectors, String model, String location, int inputTokens, Duration took) {}
