package de.rechnum.analysis;

import de.rechnum.chart.StandardChart;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The vectors of the accounts the search finds candidates among (ADR 0054), each made of the account's name, its
 * description and what it fits for ("Passt für"); what it is not for goes to the choice of an account, not to the
 * search, as it describes other things (ADR 0057). An account's vector is made once for its text: a new version of the
 * standard takes over the vector of an account whose text it did not change, and a copy's account is embedded again
 * only when its text changed. Run inside a transaction of the run's organization.
 */
@Component
class AccountVectors {

    private final JdbcClient jdbc;

    AccountVectors(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** What of an account is embedded. */
    static String text(String name, String description, List<String> fitsFor) {
        var text = name + "\n" + description;
        return fitsFor.isEmpty() ? text : text + "\nPasst für: " + String.join("; ", fitsFor);
    }

    /**
     * The standard's accounts without a vector of the model, taking over the vector of the same text another version
     * keeps.
     *
     * @return the texts still to embed, by number
     */
    Map<String, Text> missingOfStandard(StandardChart chart, String model) {
        var kept = numbers(
                "select number from standard_account_vectors where chart = ? and version = ? and model = ?",
                chart.name(),
                chart.version(),
                model);
        var missing = new HashMap<String, Text>();
        for (var account : chart.accounts()) {
            if (!kept.contains(account.number())) {
                var text = text(account.name(), account.description(), account.fitsFor());
                missing.put(account.number(), new Text(account.category(), text, Vectors.hash(text)));
            }
        }
        if (!missing.isEmpty()) {
            // In one statement: a new version keeps most accounts' texts.
            var numbers = List.copyOf(missing.keySet());
            jdbc.sql("""
                            insert into standard_account_vectors
                                (chart, version, number, category, text_hash, model, embedding)
                            select distinct on (wanted.number) :chart, :version, wanted.number, wanted.category,
                                wanted.text_hash, kept.model, kept.embedding
                            from unnest(cast(:numbers as text[]), cast(:categories as text[]), cast(:hashes as text[]))
                                as wanted (number, category, text_hash)
                            join standard_account_vectors kept on kept.model = :model and kept.text_hash = wanted.text_hash
                            on conflict do nothing""")
                    .param("chart", chart.name())
                    .param("version", chart.version())
                    .param("model", model)
                    .param("numbers", numbers.toArray(String[]::new))
                    .param(
                            "categories",
                            numbers.stream()
                                    .map(number -> missing.get(number).category())
                                    .toArray(String[]::new))
                    .param(
                            "hashes",
                            numbers.stream()
                                    .map(number -> missing.get(number).hash())
                                    .toArray(String[]::new))
                    .update();
            numbers(
                            "select number from standard_account_vectors where chart = ? and version = ? and model = ?",
                            chart.name(),
                            chart.version(),
                            model)
                    .forEach(missing::remove);
        }
        return missing;
    }

    /** Keeps the vectors of the standard's accounts made for the texts, in their order, in one statement. */
    void keepOfStandard(StandardChart chart, String model, List<String> numbers, List<Text> texts, List<float[]> made) {
        jdbc.sql("""
                        insert into standard_account_vectors
                            (chart, version, number, category, text_hash, model, embedding)
                        select :chart, :version, made.number, made.category, made.text_hash, :model,
                            cast(made.embedding as vector)
                        from unnest(cast(:numbers as text[]), cast(:categories as text[]), cast(:hashes as text[]),
                            cast(:embeddings as text[])) as made (number, category, text_hash, embedding)
                        on conflict do nothing""")
                .param("chart", chart.name())
                .param("version", chart.version())
                .param("model", model)
                .param("numbers", numbers.toArray(String[]::new))
                .param("categories", texts.stream().map(Text::category).toArray(String[]::new))
                .param("hashes", texts.stream().map(Text::hash).toArray(String[]::new))
                .param("embeddings", made.stream().map(Vectors::literal).toArray(String[]::new))
                .update();
    }

    /**
     * Brings the vectors of a copy's changed and own accounts in line with their texts: a vector of an account no
     * longer changed goes, one whose category alone changed takes it.
     *
     * @param accounts the copy's changed and own accounts it uses, by number
     * @return the texts to embed, by number
     */
    Map<String, Text> missingOfCopy(UUID organizationId, UUID copyId, String model, Map<String, Text> accounts) {
        var kept = new HashMap<String, String>();
        jdbc.sql(
                        "select number, text_hash from chart_copy_account_vectors where tenant_id = ? and copy_id = ? and model = ?")
                .params(organizationId, copyId, model)
                .query((row, index) -> kept.put(row.getString("number"), row.getString("text_hash")))
                .list();
        var missing = new HashMap<String, Text>();
        for (var number : kept.keySet()) {
            if (!accounts.containsKey(number)) {
                jdbc.sql("delete from chart_copy_account_vectors where tenant_id = ? and copy_id = ? and number = ?")
                        .params(organizationId, copyId, number)
                        .update();
            }
        }
        accounts.forEach((number, text) -> {
            if (text.hash().equals(kept.get(number))) {
                jdbc.sql("""
                                update chart_copy_account_vectors set category = ?
                                where tenant_id = ? and copy_id = ? and number = ? and category <> ?""")
                        .params(text.category(), organizationId, copyId, number, text.category())
                        .update();
            } else {
                missing.put(number, text);
            }
        });
        return missing;
    }

    void keepOfCopy(UUID organizationId, UUID copyId, String model, String number, Text text, float[] vector) {
        jdbc.sql("""
                        insert into chart_copy_account_vectors
                            (tenant_id, copy_id, number, category, text_hash, model, embedding)
                        values (?, ?, ?, ?, ?, ?, cast(? as vector))
                        on conflict (copy_id, model, number)
                        do update set category = excluded.category, text_hash = excluded.text_hash,
                            embedding = excluded.embedding""")
                .params(organizationId, copyId, number, text.category(), text.hash(), model, Vectors.literal(vector))
                .update();
    }

    /**
     * The accounts of the categories nearest to the description, nearest first: the standard's, but for the ones the
     * copy in use changed, added or does not use, and the copy's own vectors of those it changed or added.
     *
     * @param copyId the copy in use; null when the standard is
     * @param ofTheCopy the numbers the copy changed, added or does not use, which the standard's vectors leave out
     * @param unused the numbers the copy does not use, never a candidate
     */
    List<Near> nearest(
            StandardChart chart,
            @Nullable UUID copyId,
            List<String> ofTheCopy,
            List<String> unused,
            UUID documentId,
            String model,
            String textHash,
            List<String> categories,
            int most) {
        if (categories.isEmpty() || most <= 0) {
            return List.of();
        }
        // A search filtered by category reads on until it has enough rows, not only the index's first ones.
        jdbc.sql("set local hnsw.iterative_scan = relaxed_order").update();
        return jdbc.sql("""
                        with query as (
                            select embedding from position_description_vectors
                            where document_id = :document and model = :model and text_hash = :hash limit 1)
                        select number, distance from (
                            select s.number, s.embedding <=> q.embedding as distance
                            from standard_account_vectors s, query q
                            where s.chart = :chart and s.version = :version and s.model = :model
                              and s.category = any(:categories) and not (s.number = any(:ofTheCopy))
                            union all
                            select c.number, c.embedding <=> q.embedding
                            from chart_copy_account_vectors c, query q
                            where c.copy_id = cast(:copy as uuid) and c.model = :model and c.category = any(:categories)
                              and not (c.number = any(:unused))) candidates
                        order by distance, number limit :most""")
                .param("document", documentId)
                .param("model", model)
                .param("hash", textHash)
                .param("chart", chart.name())
                .param("version", chart.version())
                .param("categories", categories.toArray(String[]::new))
                .param("ofTheCopy", ofTheCopy.toArray(String[]::new))
                .param("copy", copyId)
                .param("unused", unused.toArray(String[]::new))
                .param("most", most)
                .query((row, index) -> new Near(row.getString("number"), row.getDouble("distance")))
                .list();
    }

    private List<String> numbers(String sql, Object... params) {
        return new ArrayList<>(jdbc.sql(sql).params(params).query(String.class).list());
    }

    /** An account's text to embed, with what it is kept by. */
    record Text(String category, String text, String hash) {}

    /** @param distance its cosine distance from the description: 0 for the same direction, 2 for the opposite */
    record Near(String number, double distance) {}
}
