package de.rechnum.analysis;

import java.util.List;

/**
 * Turns texts into vectors for search by meaning (ADR 0054): the only way the analysis reaches an embedding model, so
 * it knows no provider's types. Steps embed through {@link EmbeddingCalls}, which records each call and checks its
 * answer.
 */
interface TextEmbeddings {

    /** The model that is asked, for the record of a call that gave nothing back. */
    String name();

    /**
     * Embeds the texts in one call, for the task, as many as {@link EmbeddingCalls} gives. Passing failures of the
     * provider are tried again inside; what still fails is thrown.
     */
    Embedded embed(Embedding.Task task, List<String> texts);
}
