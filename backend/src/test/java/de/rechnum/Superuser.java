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

    /**
     * Changes entries as someone with full access to the database would: with the append-only guard switched off for
     * this session only, so other sessions keep it (ADR 0016).
     */
    public void tamper(String sql, Object... params) {
        jdbc.sql("set session_replication_role = replica").update();
        try {
            jdbc.sql(sql).params(params).update();
        } finally {
            jdbc.sql("reset session_replication_role").update();
        }
    }

    @Override
    public void close() {
        dataSource.destroy();
    }
}
