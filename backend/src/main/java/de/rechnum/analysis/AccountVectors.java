package de.rechnum.analysis;

import de.rechnum.chart.StandardChart;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The vectors of the accounts the search finds candidates among (ADR 0054), each made of the account's name, its
 * description and what it fits for ("Passt für"); what it is not for goes to the choice of an account, not to the
 * search, as it describes other things (ADR 0057). Only accounts of a category some invoice offers get one: the others
 * are never searched (ADR 0057). An account's vector is made once for its text: a new version of the standard, and a
 * copy's account whose text is the standard's, take over the vector of the same text, and a copy's account is embedded
 * again only when its text changed. Run inside a transaction of the run's organization.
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

    /** The codes of the chart's categories some invoice offers: only their accounts are ever searched. */
    static Set<String> searched(StandardChart chart) {
        var codes = new HashSet<String>();
        chart.categories().stream()
                .filter(StandardChart.Category::candidates)
                .forEach(category -> codes.add(category.code()));
        return codes;
    }

    /**
     * The standard's searched accounts without a vector of the model, after taking over the vector of the same text
     * another version keeps.
     *
     * @return the texts still to embed, by number
     */
    Map<String, Text> missingOfStandard(StandardChart chart, String model) {
        var searched = searched(chart);
        var wanted = new LinkedHashMap<String, Text>();
        for (var account : chart.accounts()) {
            if (searched.contains(account.category())) {
                var text = text(account.name(), account.description(), account.fitsFor());
                wanted.put(account.number(), new Text(account.category(), text, Vectors.hash(text)));
            }
        }
        var missing = withoutStandardVector(chart, model, wanted);
        if (!missing.isEmpty()) {
            // In one statement: a new version keeps most accounts' texts.
            jdbc.sql("""
                            insert into standard_account_vectors
                                (chart, version, number, category, text_hash, model, embedding)
                            select distinct on (wanted.number) :chart, :version, wanted.number, wanted.category,
                                wanted.text_hash, kept.model, kept.embedding
                            from unnest(cast(:numbers as text[]), cast(:categories as text[]), cast(:hashes as text[]))
                                as wanted (number, category, text_hash)
                            join standard_account_vectors kept
                                on kept.model = :model and kept.text_hash = wanted.text_hash
                            on conflict do nothing""")
                    .param("chart", chart.name())
                    .param("version", chart.version())
                    .param("model", model)
                    .param("numbers", numbers(missing))
                    .param("categories", categories(missing))
                    .param("hashes", hashes(missing))
                    .update();
            missing = withoutStandardVector(chart, model, missing);
        }
        return missing;
    }

    private Map<String, Text> withoutStandardVector(StandardChart chart, String model, Map<String, Text> wanted) {
        var kept = new HashSet<>(
                jdbc.sql("select number from standard_account_vectors where chart = ? and version = ? and model = ?")
                        .params(chart.name(), chart.version(), model)
                        .query(String.class)
                        .list());
        var missing = new LinkedHashMap<String, Text>();
        wanted.forEach((number, text) -> {
            if (!kept.contains(number)) {
                missing.put(number, text);
            }
        });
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
     * Brings the vectors of a copy's changed and own accounts in line with their texts, each in one statement: a vector
     * of an account no longer changed goes, one whose category alone changed takes it, and one whose text is the same
     * as a standard account's takes over that vector.
     *
     * @param accounts the copy's changed and own accounts it uses, of a searched category, by number
     * @return the texts to embed, by number
     */
    Map<String, Text> missingOfCopy(UUID organizationId, UUID copyId, String model, Map<String, Text> accounts) {
        jdbc.sql("""
                        delete from chart_copy_account_vectors
                        where tenant_id = :organization and copy_id = :copy and model = :model
                          and not (number = any(cast(:numbers as text[])))""")
                .param("organization", organizationId)
                .param("copy", copyId)
                .param("model", model)
                .param("numbers", numbers(accounts))
                .update();
        // A text that changed takes another vector; a category that changed alone keeps the vector.
        jdbc.sql("""
                        delete from chart_copy_account_vectors kept
                        using unnest(cast(:numbers as text[]), cast(:hashes as text[])) as wanted (number, text_hash)
                        where kept.tenant_id = :organization and kept.copy_id = :copy and kept.model = :model
                          and kept.number = wanted.number and kept.text_hash <> wanted.text_hash""")
                .param("organization", organizationId)
                .param("copy", copyId)
                .param("model", model)
                .param("numbers", numbers(accounts))
                .param("hashes", hashes(accounts))
                .update();
        jdbc.sql("""
                        update chart_copy_account_vectors kept set category = wanted.category
                        from unnest(cast(:numbers as text[]), cast(:categories as text[])) as wanted (number, category)
                        where kept.tenant_id = :organization and kept.copy_id = :copy and kept.model = :model
                          and kept.number = wanted.number and kept.category <> wanted.category""")
                .param("organization", organizationId)
                .param("copy", copyId)
                .param("model", model)
                .param("numbers", numbers(accounts))
                .param("categories", categories(accounts))
                .update();
        // The same text as a standard account, such as one only moved to another category: its vector is that one's.
        jdbc.sql("""
                        insert into chart_copy_account_vectors
                            (tenant_id, copy_id, number, category, text_hash, model, embedding)
                        select distinct on (wanted.number) :organization, :copy, wanted.number, wanted.category,
                            wanted.text_hash, standard.model, standard.embedding
                        from unnest(cast(:numbers as text[]), cast(:categories as text[]), cast(:hashes as text[]))
                            as wanted (number, category, text_hash)
                        join standard_account_vectors standard
                            on standard.model = :model and standard.text_hash = wanted.text_hash
                        on conflict do nothing""")
                .param("organization", organizationId)
                .param("copy", copyId)
                .param("model", model)
                .param("numbers", numbers(accounts))
                .param("categories", categories(accounts))
                .param("hashes", hashes(accounts))
                .update();
        var kept = new HashSet<>(jdbc.sql("""
                        select number from chart_copy_account_vectors
                        where tenant_id = ? and copy_id = ? and model = ?""")
                .params(organizationId, copyId, model)
                .query(String.class)
                .list());
        var missing = new LinkedHashMap<String, Text>();
        accounts.forEach((number, text) -> {
            if (!kept.contains(number)) {
                missing.put(number, text);
            }
        });
        return missing;
    }

    /** Keeps the vectors of a copy's accounts made for the texts, in their order, in one statement. */
    void keepOfCopy(
            UUID organizationId,
            UUID copyId,
            String model,
            List<String> numbers,
            List<Text> texts,
            List<float[]> made) {
        jdbc.sql("""
                        insert into chart_copy_account_vectors
                            (tenant_id, copy_id, number, category, text_hash, model, embedding)
                        select :organization, :copy, made.number, made.category, made.text_hash, :model,
                            cast(made.embedding as vector)
                        from unnest(cast(:numbers as text[]), cast(:categories as text[]), cast(:hashes as text[]),
                            cast(:embeddings as text[])) as made (number, category, text_hash, embedding)
                        on conflict (copy_id, model, number) do update set category = excluded.category,
                            text_hash = excluded.text_hash, embedding = excluded.embedding""")
                .param("organization", organizationId)
                .param("copy", copyId)
                .param("model", model)
                .param("numbers", numbers.toArray(String[]::new))
                .param("categories", texts.stream().map(Text::category).toArray(String[]::new))
                .param("hashes", texts.stream().map(Text::hash).toArray(String[]::new))
                .param("embeddings", made.stream().map(Vectors::literal).toArray(String[]::new))
                .update();
    }

    /**
     * Whether the document keeps the vector of a description: a search without one would find nothing, and say nothing
     * of why.
     */
    boolean hasDescription(UUID documentId, String model, String textHash) {
        return jdbc.sql("""
                        select count(*) from position_description_vectors
                        where document_id = ? and model = ? and text_hash = ?""")
                        .params(documentId, model, textHash)
                        .query(Integer.class)
                        .single()
                > 0;
    }

    /**
     * The accounts of the categories nearest to the description, nearest first: the standard's, but for the ones the
     * copy in use changed, added or does not use, and the copy's own vectors of those it changed or added; none of the
     * accounts never to be a candidate, of either. The search compares the description with every account of the
     * categories, a few hundred at most, which is exact and needs no index.
     *
     * @param copyId the copy in use; null when the standard is
     * @param ofTheCopy the numbers the copy changed, added or does not use, which the standard's vectors leave out
     * @param unused the numbers never a candidate: those the copy does not use, and a small business's automatic ones;
     *     not only of the copy, so the standard's vectors leave them out too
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
        return accounts(chart, copyId, ofTheCopy, unused, documentId, model, textHash, categories, null, most);
    }

    /**
     * These accounts' distances from the description, as {@link #nearest} compares them: one without a vector, as of a
     * category no invoice searches, is left out.
     */
    List<Near> of(
            StandardChart chart,
            @Nullable UUID copyId,
            List<String> ofTheCopy,
            List<String> unused,
            UUID documentId,
            String model,
            String textHash,
            List<String> numbers) {
        if (numbers.isEmpty()) {
            return List.of();
        }
        return accounts(chart, copyId, ofTheCopy, unused, documentId, model, textHash, null, numbers, numbers.size());
    }

    // The accounts of the chart in use, as nearest() and of() take them: by their categories or by their numbers.
    private List<Near> accounts(
            StandardChart chart,
            @Nullable UUID copyId,
            List<String> ofTheCopy,
            List<String> unused,
            UUID documentId,
            String model,
            String textHash,
            @Nullable List<String> categories,
            @Nullable List<String> numbers,
            int most) {
        return jdbc.sql("""
                        with query as (
                            select embedding from position_description_vectors
                            where document_id = :document and model = :model and text_hash = :hash limit 1)
                        select number, distance from (
                            select s.number, s.embedding <=> q.embedding as distance
                            from standard_account_vectors s, query q
                            where s.chart = :chart and s.version = :version and s.model = :model
                              and (cast(:categories as text[]) is null or s.category = any(:categories))
                              and (cast(:numbers as text[]) is null or s.number = any(:numbers))
                              and not (s.number = any(:ofTheCopy)) and not (s.number = any(:unused))
                            union all
                            select c.number, c.embedding <=> q.embedding
                            from chart_copy_account_vectors c, query q
                            where c.copy_id = cast(:copy as uuid) and c.model = :model
                              and (cast(:categories as text[]) is null or c.category = any(:categories))
                              and (cast(:numbers as text[]) is null or c.number = any(:numbers))
                              and not (c.number = any(:unused))) candidates
                        order by distance, number limit :most""")
                .param("document", documentId)
                .param("model", model)
                .param("hash", textHash)
                .param("chart", chart.name())
                .param("version", chart.version())
                .param("categories", categories == null ? null : categories.toArray(String[]::new))
                .param("numbers", numbers == null ? null : numbers.toArray(String[]::new))
                .param("ofTheCopy", ofTheCopy.toArray(String[]::new))
                .param("copy", copyId)
                .param("unused", unused.toArray(String[]::new))
                .param("most", most)
                .query((row, index) -> new Near(row.getString("number"), row.getDouble("distance")))
                .list();
    }

    /**
     * How alike each of these descriptions of the document is to the earlier positions' descriptions, each by its
     * document and hash, in one query for the whole invoice: by the description's hash, the earlier position's index
     * and its cosine similarity, 1 for the same. One whose vector is gone, or of another model, is left out.
     */
    Map<String, Map<Integer, Double>> likeness(
            UUID documentId, String model, List<String> textHashes, List<UUID> documents, List<String> hashes) {
        var likeness = new HashMap<String, Map<Integer, Double>>();
        if (documents.isEmpty() || textHashes.isEmpty()) {
            return likeness;
        }
        jdbc.sql("""
                        with query as (
                            select text_hash, embedding from position_description_vectors
                            where document_id = :document and model = :model and text_hash = any(:queries)),
                        earlier as (
                            select * from unnest(cast(:documents as uuid[]), cast(:hashes as text[]))
                                with ordinality as e(document_id, text_hash, place))
                        select q.text_hash as query, e.place, 1 - (v.embedding <=> q.embedding) as similarity
                        from earlier e
                        join position_description_vectors v
                            on v.document_id = e.document_id and v.text_hash = e.text_hash and v.model = :model,
                            query q""")
                .param("document", documentId)
                .param("model", model)
                .param("queries", textHashes.toArray(String[]::new))
                .param("documents", documents.toArray(UUID[]::new))
                .param("hashes", hashes.toArray(String[]::new))
                .query((row, index) -> likeness.computeIfAbsent(row.getString("query"), query -> new HashMap<>())
                        .put(row.getInt("place") - 1, row.getDouble("similarity")))
                .list();
        return likeness;
    }

    private static String[] numbers(Map<String, Text> texts) {
        return texts.keySet().toArray(String[]::new);
    }

    private static String[] categories(Map<String, Text> texts) {
        return texts.values().stream().map(Text::category).toArray(String[]::new);
    }

    private static String[] hashes(Map<String, Text> texts) {
        return texts.values().stream().map(Text::hash).toArray(String[]::new);
    }

    /** An account's text to embed, with what it is kept by. */
    record Text(String category, String text, String hash) {}

    /** @param distance its cosine distance from the description: 0 for the same direction, 2 for the opposite */
    record Near(String number, double distance) {}
}
