package de.rechnum.tenancy;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Changes what row-level security allows for the rest of the current transaction, for work outside the tenant or user
 * of the access token (ADR 0020). It does not change Hibernate's tenant filter, which is fixed when the transaction
 * starts.
 */
@Component
public class RowLevelSecurity {

    private final JdbcClient jdbc;

    RowLevelSecurity(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Acts in the given tenant, for example in an organization that is being created. */
    public void actInTenant(UUID tenantId) {
        set("app.tenant_id", tenantId);
    }

    /** Acts as the given user, for example for a refresh, which comes without an access token. */
    public void actAsUser(UUID userId) {
        set("app.user_id", userId);
    }

    // Local to the transaction: the setting ends with it and never reaches the pool.
    private void set(String setting, UUID value) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Row-level security settings need a transaction");
        }
        jdbc.sql("select set_config(?, ?, true)")
                .params(setting, value.toString())
                .query()
                .singleRow();
    }
}
