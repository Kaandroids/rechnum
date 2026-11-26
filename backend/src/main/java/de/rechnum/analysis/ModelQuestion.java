package de.rechnum.analysis;

import tools.jackson.databind.JsonNode;

/**
 * What a step asks the model about a document.
 *
 * @param prompt the name of the prompt, such as {@code call-a}; with its version it tells which text was asked
 * @param instructions the prompt's text. It goes to the model apart from the document, which is data and never an
 *     instruction
 * @param schema the JSON Schema the answer has to follow
 * @param pdf the document's file
 * @param maxOutputTokens the most the answer may take; a long list of positions needs more than a page of values
 */
record ModelQuestion(
        String prompt,
        int promptVersion,
        String instructions,
        int schemaVersion,
        JsonNode schema,
        byte[] pdf,
        int maxOutputTokens) {

    ModelQuestion(
            String prompt, int promptVersion, String instructions, int schemaVersion, JsonNode schema, byte[] pdf) {
        this(prompt, promptVersion, instructions, schemaVersion, schema, pdf, GeminiModel.MAX_OUTPUT_TOKENS);
    }

    ModelQuestion withMaxOutputTokens(int tokens) {
        return new ModelQuestion(prompt, promptVersion, instructions, schemaVersion, schema, pdf, tokens);
    }
}
