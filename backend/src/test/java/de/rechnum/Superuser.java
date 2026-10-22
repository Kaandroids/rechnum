package de.rechnum;

import org.postgresql.Driver;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The database's superuser, which bypasses row-level security: for test setup and checks that act across tenants. The
 * application itself never connects like this (ADR 0020).
 */
public final class Superuser {

    private final JdbcClient jdbc;

    Superuser(PostgreSQLContainer postgresContainer) {
        jdbc = JdbcClient.create(new SimpleDriverDataSource(
                new Driver(),
                postgresContainer.getJdbcUrl(),
                postgresContainer.getUsername(),
                postgresContainer.getPassword()));
    }

    public JdbcClient.StatementSpec sql(String sql) {
        return jdbc.sql(sql);
    }
}
