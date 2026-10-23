package de.rechnum.tenancy;

import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Runs work in the current transaction with another tenant or user for row-level security (ADR 0020), for work outside
 * the tenant or user of the access token. The previous setting is restored afterwards, so callers keep their own. It
 * does not change Hibernate's tenant filter, which is fixed when the transaction starts.
 */
@Component
public class RowLevelSecurity {

    private static final String TENANT = "app.tenant_id";
    private static final String USER = "app.user_id";
    private static final String TOKEN_HASH = "app.token_hash";

    private final JdbcClient jdbc;

    RowLevelSecurity(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Runs the work in the given tenant, for example in an organization that is being created. Hibernate writes rows
     * when it flushes, so work that writes through Hibernate flushes before it returns.
     */
    public <T> T inTenant(UUID tenantId, Supplier<T> work) {
        return with(TENANT, tenantId.toString(), work);
    }

    /** Runs the work as the given user, for example for a refresh, which comes without an access token. */
    public <T> T asUser(UUID userId, Supplier<T> work) {
        return with(USER, userId.toString(), work);
    }

    /**
     * Runs the work as the holder of an emailed link, given by the hash of its token. Policies that allow it let the
     * holder see the row the link stands for, for example an invitation to an organization they do not belong to yet.
     */
    public <T> T asLinkHolder(String tokenHash, Supplier<T> work) {
        return with(TOKEN_HASH, tokenHash, work);
    }

    private <T> T with(String setting, String value, Supplier<T> work) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Row-level security settings need a transaction");
        }
        var previous = jdbc.sql("select coalesce(current_setting(?, true), '')")
                .param(setting)
                .query(String.class)
                .single();
        set(setting, value);
        T result;
        try {
            result = work.get();
        } catch (RuntimeException e) {
            // After a database error the transaction is aborted and ends with the setting anyway.
            try {
                set(setting, previous);
            } catch (RuntimeException restoreFailure) {
                e.addSuppressed(restoreFailure);
            }
            throw e;
        }
        set(setting, previous);
        return result;
    }

    // Local to the transaction: the setting ends with it and never reaches the pool.
    private void set(String setting, String value) {
        jdbc.sql("select set_config(?, ?, true)").params(setting, value).query().singleRow();
    }
}
