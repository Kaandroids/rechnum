package de.rechnum.analysis;

import java.nio.charset.StandardCharsets;
import tools.jackson.databind.JsonNode;

/**
 * What a step asks the model: about a document, or about a text a step put together.
 *
 * @param prompt the name of the prompt, such as {@code call-a}; with its version it tells which text was asked
 * @param instructions the prompt's text. It goes to the model apart from the input, which is data and never an
 *     instruction
 * @param schema the JSON Schema the answer has to follow
 * @param input what the question is about
 * @param maxOutputTokens the most the answer may take; a long list of positions needs more than a page of values
 */
record ModelQuestion(
        String prompt,
        int promptVersion,
        String instructions,
        int schemaVersion,
        JsonNode schema,
        Input input,
        int maxOutputTokens) {

    ModelQuestion(
            String prompt, int promptVersion, String instructions, int schemaVersion, JsonNode schema, byte[] pdf) {
        this(prompt, promptVersion, instructions, schemaVersion, schema, new Input.Pdf(pdf));
    }

    ModelQuestion(
            String prompt, int promptVersion, String instructions, int schemaVersion, JsonNode schema, Input input) {
        this(prompt, promptVersion, instructions, schemaVersion, schema, input, GeminiModel.MAX_OUTPUT_TOKENS);
    }

    ModelQuestion withMaxOutputTokens(int tokens) {
        return new ModelQuestion(prompt, promptVersion, instructions, schemaVersion, schema, input, tokens);
    }

    /** What a question is about, which the model takes as data. */
    sealed interface Input {

        /** What the recorded model finds its answer by (RecordedModel). */
        byte[] recordingKey();

        /** A document's file. */
        record Pdf(byte[] file) implements Input {

            @Override
            public byte[] recordingKey() {
                return file;
            }
        }

        /**
         * A text a step put together, such as an invoice's positions with what the organization does.
         *
         * @param recordedBy the part of the text a sample document gives it: its answer is recorded once, whatever the
         *     settings of the organization the sample is analysed in
         */
        record Text(String text, String recordedBy) implements Input {

            @Override
            public byte[] recordingKey() {
                return recordedBy.getBytes(StandardCharsets.UTF_8);
            }
        }
    }
}
