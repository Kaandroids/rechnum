package de.rechnum.identity;

import org.jspecify.annotations.Nullable;

/**
 * A user's first and last name as they gave them (#159). Either part is null for accounts made before names were asked,
 * which are shown by their email address instead.
 */
public record PersonName(
        @Nullable String firstName, @Nullable String lastName) {

    /** Accounts without a name, as all accounts were before #159. */
    public static final PersonName NONE = new PersonName(null, null);

    /** The name as typed: surrounding spaces go, and a blank part counts as not given. */
    public static PersonName of(@Nullable String firstName, @Nullable String lastName) {
        return new PersonName(clean(firstName), clean(lastName));
    }

    private static @Nullable String clean(@Nullable String part) {
        if (part == null) {
            return null;
        }
        var stripped = part.strip();
        return stripped.isEmpty() ? null : stripped;
    }
}
