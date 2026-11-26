package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

/**
 * Account assignment compares vectors by cosine distance in an HNSW index, whose iterative scan keeps filtered searches
 * full (ADR 0054): the database offers all of it to the application's role.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class VectorSearchTest {

    @Autowired
    private JdbcClient jdbc;

    @Test
    void comparesVectorsByCosineDistance() {
        assertThat(jdbc.sql("select round(('[1, 0, 0]'::vector <=> '[0, 1, 0]'::vector)::numeric, 3)")
                        .query(String.class)
                        .single())
                .isEqualTo("1.000");
    }

    // The setting a search turns on: unknown to a pgvector without the iterative scan, which fails here.
    @Test
    @Transactional
    void searchesAnHnswIndexIteratively() {
        jdbc.sql("set local hnsw.iterative_scan = relaxed_order").update();

        assertThat(jdbc.sql("show hnsw.iterative_scan").query(String.class).single())
                .isEqualTo("relaxed_order");
        assertThat(jdbc.sql("select count(*) from pg_am where amname = 'hnsw'")
                        .query(Integer.class)
                        .single())
                .isOne();
    }
}
