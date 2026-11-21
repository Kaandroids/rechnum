package de.rechnum.analysis;

import java.time.Duration;

/**
 * What the model gave, with what it took: the numbers a call is paid by and followed with afterwards.
 *
 * @param text the answer as it came, meant to be JSON following the question's schema
 * @param model the model that was asked, such as {@code gemini-3.5-flash-lite}
 * @param modelVersion the exact version that answered, as the provider names it
 * @param location where the provider processed the call, such as {@code eu}
 * @param finishReason why the answer ended, as the provider names it; {@code STOP} for a complete answer
 * @param thinkingTokens tokens the model spent before answering, paid as output
 */
record ModelAnswer(
        String text,
        String model,
        String modelVersion,
        String location,
        String finishReason,
        int inputTokens,
        int outputTokens,
        int thinkingTokens,
        Duration took) {

    /** The reason a complete answer ends with. */
    static final String COMPLETE = "STOP";
}
