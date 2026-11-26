package de.rechnum.analysis;

/** What a person types for a name or a line of business, written as the settings keep it. */
final class OwnWords {

    private OwnWords() {}

    /** With every run of spaces, a no-break one too, as one, and none around. */
    static String written(String words) {
        return words.replaceAll("(?U)\\s+", " ").strip();
    }

    /** Between 1 and the most characters, counted as people and PostgreSQL count them, not as UTF-16 units. */
    static boolean fits(String written, int most) {
        var characters = written.codePointCount(0, written.length());
        return characters >= 1 && characters <= most;
    }
}
