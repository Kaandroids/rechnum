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

    // A position's account is chosen again in its row, and goes only with its invoice: never moved or removed.
    @Test
    void theApplicationRoleCannotMoveOrRemoveTheAccountsOfPositions() {
        assertThat(privilege("has_table_privilege('invoice_position_accounts', 'delete')"))
                .isFalse();
        for (var column : java.util.List.of("tenant_id", "invoice_id", "place")) {
            assertThat(privilege("has_column_privilege('invoice_position_accounts', '" + column + "', 'update')"))
                    .as(column)
                    .isFalse();
        }
        assertThat(privilege("has_column_privilege('invoice_position_accounts', 'account', 'update')"))
                .isTrue();
    }

    private boolean privilege(String check) {
        return jdbc.sql("select " + check).query(Boolean.class).single();
    }

    @Test
    void theApplicationRoleCannotRewriteTheMigrationHistory() {
        assertThatThrownBy(() -> jdbc.sql("delete from flyway_schema_history").update())
                .isInstanceOf(DataAccessException.class);
    }
}
