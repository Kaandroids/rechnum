package de.rechnum.identity;

import org.jspecify.annotations.Nullable;

/**
 * A user's first and last name as they gave them (#159), trimmed; a blank part counts as not given. Either part is null
 * for accounts made before names were asked, which are shown by their email address instead.
 */
public record PersonName(
        @Nullable String firstName, @Nullable String lastName) {

    /** The longest part, in characters as the database counts them (V10). */
    public static final int MAX_LENGTH = 100;

    /** Accounts without a name, as all accounts were before #159. */
    public static final PersonName NONE = new PersonName(null, null);

    // In the constructor, so no caller can store a name that was not cleaned.
    public PersonName {
        firstName = clean(firstName);
        lastName = clean(lastName);
    }

    static @Nullable String clean(@Nullable String part) {
        if (part == null) {
            return null;
        }
        var stripped = part.strip();
        // A part made only of invisible characters, such as a zero-width space, is as good as blank.
        return stripped.codePoints()
                        .allMatch(c -> Character.isWhitespace(c) || Character.getType(c) == Character.FORMAT)
                ? null
                : stripped;
    }
}
