package de.rechnum.analysis;

import java.util.regex.Pattern;

/**
 * A printed text as the readers of dates, numbers and addresses take it. A typeset document puts no-break and narrow
 * spaces between the groups of a number and after a day's dot, and typographic dashes where a keyboard has a hyphen;
 * they mean the same and are read as the plain ones.
 */
final class Printed {

    // Every kind of space, the no-break and narrow ones included, which Java's \s leaves out.
    private static final Pattern SPACES = Pattern.compile("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000]+");
    private static final Pattern DASHES = Pattern.compile("[\\u2010-\\u2015\\u2212]");

    private Printed() {}

    /** With single plain spaces, none around it, and plain hyphens. */
    static String plain(String printed) {
        return DASHES.matcher(SPACES.matcher(printed).replaceAll(" "))
                .replaceAll("-")
                .strip();
    }
}
