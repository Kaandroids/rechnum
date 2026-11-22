package de.rechnum;

/** How a search term the user typed is looked for in a text, the same in every list that searches. */
public final class SearchTerms {

    private SearchTerms() {}

    /**
     * A pattern for {@code ilike … escape '\'} that matches a text containing the term as typed, in any case. A
     * {@code %} or {@code _} in the term is looked for as itself, not as "anything".
     */
    public static String containing(String term) {
        return "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }
}
