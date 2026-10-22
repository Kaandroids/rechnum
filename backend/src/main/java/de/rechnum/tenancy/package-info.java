/**
 * Tenant isolation (ADR 0003): Hibernate adds the tenant filter to entities with a {@code @TenantId}, and every
 * connection carries the tenant and user of the request for PostgreSQL's row-level security (ADR 0020). Both take the
 * tenant from the access token (ADR 0019). Code that acts in a tenant other than the token's uses
 * {@link de.rechnum.tenancy.RowLevelSecurity}.
 */
package de.rechnum.tenancy;
