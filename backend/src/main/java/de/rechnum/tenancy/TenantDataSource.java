package de.rechnum.tenancy;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Sets the request's tenant and user on every connection taken from the pool, for row-level security (ADR 0020). Both
 * are always written, empty when the request has none, so no setting survives into the next use of a pooled connection.
 */
class TenantDataSource extends DelegatingDataSource {

    TenantDataSource(DataSource dataSource) {
        super(dataSource);
    }

    @Override
    public Connection getConnection() throws SQLException {
        var connection = super.getConnection();
        try (var statement = connection.prepareStatement(
                "select set_config('app.tenant_id', ?, false), set_config('app.user_id', ?, false)")) {
            statement.setString(1, setting(RequestTenant.tenantId()));
            statement.setString(2, setting(RequestTenant.userId()));
            statement.execute();
        } catch (SQLException | RuntimeException e) {
            connection.close();
            throw e;
        }
        return connection;
    }

    // Connections for other credentials would skip the settings.
    @Override
    public Connection getConnection(String username, String password) {
        throw new UnsupportedOperationException("The application connects with its own role only (ADR 0020)");
    }

    private static String setting(Optional<UUID> id) {
        return id.map(UUID::toString).orElse("");
    }
}
