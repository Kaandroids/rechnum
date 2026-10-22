package de.rechnum.tenancy;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.ConnectionBuilder;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Sets the request's tenant and user on every connection taken from the pool and resets them when it goes back, for
 * row-level security (ADR 0020). An idle connection carries no tenant, so a connection used without these settings sees
 * nothing.
 *
 * <p>The settings live in the database session, so a pooler in front of PostgreSQL must keep a client on one server
 * connection (session pooling); transaction pooling would mix the settings of different clients.
 */
class TenantDataSource extends DelegatingDataSource {

    private static final String SET =
            "select set_config('app.tenant_id', ?, false), set_config('app.user_id', ?, false)";

    TenantDataSource(DataSource dataSource) {
        super(dataSource);
    }

    @Override
    public Connection getConnection() throws SQLException {
        var connection = super.getConnection();
        try {
            var tenant = RequestTenant.current();
            apply(connection, tenant.tenantId(), tenant.userId());
        } catch (SQLException | RuntimeException e) {
            connection.close();
            throw e;
        }
        return resettingOnClose(connection);
    }

    // Connections for other credentials or built elsewhere would skip the settings.
    @Override
    public Connection getConnection(String username, String password) {
        throw new UnsupportedOperationException("The application connects with its own role only (ADR 0020)");
    }

    @Override
    public ConnectionBuilder createConnectionBuilder() {
        throw new UnsupportedOperationException("Connections come from getConnection() only (ADR 0020)");
    }

    private static void apply(Connection connection, String tenantId, String userId) throws SQLException {
        try (var statement = connection.prepareStatement(SET)) {
            statement.setString(1, tenantId);
            statement.setString(2, userId);
            statement.execute();
        }
    }

    // The pool hands out its own proxy; closing it returns the connection, so the reset runs first.
    private static Connection resettingOnClose(Connection connection) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(), new Class<?>[] {Connection.class}, (proxy, method, args) -> {
                    if (method.getName().equals("close") && !connection.isClosed()) {
                        try {
                            apply(connection, "", "");
                        } finally {
                            connection.close();
                        }
                        return null;
                    }
                    try {
                        return method.invoke(connection, args);
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
    }
}
