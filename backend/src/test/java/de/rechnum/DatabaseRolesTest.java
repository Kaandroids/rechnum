package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Row-level security only protects if the application's role cannot switch it off (ADR 0020). */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DatabaseRolesTest {

    @Autowired
    private JdbcClient jdbc;

    // Account assignment compares vectors by cosine distance in an HNSW index (ADR 0054): the extension is there, in a
    // version with the iterative index scan (0.8), and the application's role may use it.
    @Test
    void theDatabaseSearchesVectors() {
        var version = jdbc.sql("select extversion from pg_extension where extname = 'vector'")
                .query(String.class)
                .single();
        assertThat(version).matches("0\\.([89]|\\d{2,})\\..*|[1-9].*");
        assertThat(jdbc.sql("select round(('[1, 0, 0]'::vector <=> '[0, 1, 0]'::vector)::numeric, 3)")
                        .query(String.class)
                        .single())
                .isEqualTo("1.000");
        assertThat(jdbc.sql("select count(*) from pg_am where amname = 'hnsw'")
                        .query(Integer.class)
                        .single())
                .isOne();
    }

    @Test
    void theApplicationConnectsAsItsOwnRole() {
        assertThat(jdbc.sql("select current_user").query(String.class).single()).isEqualTo("rechnum_app");
    }

    @Test
    void theApplicationRoleCannotBypassRowLevelSecurity() {
        var role = jdbc.sql("select rolsuper, rolbypassrls from pg_roles where rolname = current_user")
                .query((rs, row) -> new boolean[] {rs.getBoolean("rolsuper"), rs.getBoolean("rolbypassrls")})
                .single();

        assertThat(role[0]).as("superuser").isFalse();
        assertThat(role[1]).as("bypassrls").isFalse();
    }

    // Table owners skip row-level security unless it is forced.
    @Test
    void theApplicationRoleOwnsNoTables() {
        assertThat(jdbc.sql("select count(*) from pg_tables where tableowner = current_user")
                        .query(Integer.class)
                        .single())
                .isZero();
        assertThat(jdbc.sql(
                                "select count(*) from pg_tables where schemaname = 'public' and tableowner = 'rechnum_owner'")
                        .query(Integer.class)
                        .single())
                .isPositive();
    }

    @Test
    void theApplicationRoleCannotChangeTheSchema() {
        assertThatThrownBy(() -> jdbc.sql("create table intruder (id int)").update())
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() ->
                        jdbc.sql("alter table users disable row level security").update())
                .isInstanceOf(DataAccessException.class);
    }

    @Test
    void theApplicationRoleCannotRewriteTheMigrationHistory() {
        assertThatThrownBy(() -> jdbc.sql("delete from flyway_schema_history").update())
                .isInstanceOf(DataAccessException.class);
    }
}
