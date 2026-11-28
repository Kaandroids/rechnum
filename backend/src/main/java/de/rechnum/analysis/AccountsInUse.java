package de.rechnum.analysis;

import de.rechnum.invoice.UsableAccounts;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** The accounts of the organization's chart in use, a standard or a copy of it (ADR 0055, 0058). */
@Component
class AccountsInUse implements UsableAccounts {

    private final ChartSettings settings;
    private final ChartCopies copies;

    AccountsInUse(ChartSettings settings, ChartCopies copies) {
        this.settings = settings;
        this.copies = copies;
    }

    @Override
    public Optional<Account> find(UUID organizationId, String number) {
        var chart = settings.inUse(organizationId);
        var accounts = chart.copy() != null
                ? copies.accountsOf(organizationId, chart.copy().id())
                : copies.standardAccounts(Objects.requireNonNull(chart.chart()));
        return accounts.stream()
                .filter(account -> account.number().equals(number) && !account.unused())
                .findFirst()
                .map(account -> new Account(account.number(), account.automatic()));
    }
}
