package de.rechnum.invoice;

import java.util.Optional;
import java.util.UUID;

/**
 * The accounts an organization can book to: those of its chart in use it does not mark as unused (ADR 0053, 0055). The
 * analysis implements it, so the dependency runs from the analysis to the invoices only.
 */
public interface UsableAccounts {

    /**
     * In the caller's transaction and in the given organization.
     *
     * @return empty for a number the chart in use does not have, or has as unused
     */
    Optional<Account> find(UUID organizationId, String number);

    /** @param automatic an automatic account (Automatikkonto): its tax is in the account, it takes no booking key */
    record Account(String number, boolean automatic) {}
}
