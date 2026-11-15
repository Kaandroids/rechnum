package de.rechnum.audit;

import org.jspecify.annotations.Nullable;

// RFC 4180. Values are written as they are, a leading "=" included: changing one would break the check of its hash
// (ADR 0028). A missing value is an empty cell and an empty text a quoted one, since the hash tells them apart.
final class Csv {

    static String cell(@Nullable String value) {
        if (value == null) {
            return "";
        }
        if (value.isEmpty()) {
            return "\"\"";
        }
        if (value.indexOf(',') < 0 && value.indexOf('"') < 0 && value.indexOf('\r') < 0 && value.indexOf('\n') < 0) {
            return value;
        }
        return '"' + value.replace("\"", "\"\"") + '"';
    }

    private Csv() {}
}
