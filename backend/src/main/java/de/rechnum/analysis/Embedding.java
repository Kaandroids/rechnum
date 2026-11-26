package de.rechnum.analysis;

/** What every vector of rechnum is made by and how long it is (ADR 0054). */
final class Embedding {

    /** Gemini Embedding 2: on Google's EU multi-region, which gemini-embedding-001 is not. */
    static final String MODEL = "gemini-embedding-2";

    /** As the model recommends, and within the 2000 pgvector's HNSW index takes for a {@code vector}. */
    static final int DIMENSIONS = 1536;

    /** Google refuses a call with more ("The number of requests must be between 1 and 250"). */
    static final int MOST_PER_CALL = 250;

    private Embedding() {}

    /**
     * What a text is embedded for, said in the text itself: the model takes no task of its own, and a search compares a
     * query with documents made for it.
     */
    enum Task {
        /** What is looked for, such as a position's description. */
        QUERY("task: search result | query: "),
        /** What is looked among, such as an account with its examples. */
        DOCUMENT("title: none | text: ");

        private final String prefix;

        Task(String prefix) {
            this.prefix = prefix;
        }

        String prefixed(String text) {
            return prefix + text;
        }
    }
}
