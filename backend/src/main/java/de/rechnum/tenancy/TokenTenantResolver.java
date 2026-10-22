package de.rechnum.tenancy;

import java.util.UUID;
import org.hibernate.context.spi.CurrentTenantIdentifierResolver;

// Hibernate's tenant for entities with a @TenantId (ADR 0003). Without a selected organization it is a
// tenant no organization has, so queries find nothing and inserts fail instead of reaching all tenants.
class TokenTenantResolver implements CurrentTenantIdentifierResolver<UUID> {

    static final UUID NO_TENANT = new UUID(0, 0);

    @Override
    public UUID resolveCurrentTenantIdentifier() {
        return RequestTenant.tenantId().orElse(NO_TENANT);
    }

    @Override
    public boolean validateExistingCurrentSessions() {
        return true;
    }
}
