package de.rechnum.identity;

import java.util.Locale;

/** Emails are stored in lower case (see V1 migration), so every lookup must normalize the same way. */
public final class EmailAddresses {

    private EmailAddresses() {}

    public static String normalize(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }
}
