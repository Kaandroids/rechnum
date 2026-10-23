package de.rechnum;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The database's superuser, which bypasses row-level security: for test setup and checks that act across tenants. The
 * application itself never connects like this (ADR 0020).
 */
public final class Superuser implements AutoCloseable {

    private final SingleConnectionDataSource dataSource;
    private final JdbcClient jdbc;

    // One connection for all statements; tests run them one after another.
    Superuser(PostgreSQLContainer postgresContainer) {
        dataSource = new SingleConnectionDataSource(
                postgresContainer.getJdbcUrl(), postgresContainer.getUsername(), postgresContainer.getPassword(), true);
        jdbc = JdbcClient.create(dataSource);
    }

    public JdbcClient.StatementSpec sql(String sql) {
        return jdbc.sql(sql);
    }

    @Override
    public void close() {
        dataSource.destroy();
    }
}
