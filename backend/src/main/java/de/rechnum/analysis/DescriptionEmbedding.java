package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * The account assignment's step "embed" (ADR 0053, 0054): each description the step "describe" wrote becomes a vector,
 * kept with the document. A description the organization's documents already have a vector of takes it over: a text is
 * embedded once, and only the ones new to the organization go to the model, in one call.
 */
@Component
class DescriptionEmbedding implements AnalysisStep {

    private final EmbeddingCalls embeddings;
    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final JsonMapper json;

    DescriptionEmbedding(
            EmbeddingCalls embeddings,
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            PlatformTransactionManager transactions,
            JsonMapper json) {
        this.embeddings = embeddings;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = new TransactionTemplate(transactions);
        this.json = json;
    }

    @Override
    public String id() {
        return "embed";
    }

    @Override
    public int version() {
        return 1;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                StepDescription.Kind.EXTERNAL_SERVICE,
                "Turns each description into a vector, once for each text the organization's documents have",
                List.of("describe"),
                List.of("for each position: the vector of its description, kept with the document"));
    }

    // It reads the vectors the organization's other documents keep, which change without this run.
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public Object run(StepContext context) {
        var described = json.treeToValue(context.output("describe"), PositionDescribing.Descriptions.class);
        var model = embeddings.model();
        var hashes = new LinkedHashMap<String, String>();
        var positions = new ArrayList<Embedded>();
        for (var position : described.positions()) {
            var hash = Vectors.hash(position.description());
            hashes.put(hash, position.description());
            positions.add(new Embedded(position.place(), hash));
        }
        if (hashes.isEmpty()) {
            return new Embeddings(model, positions);
        }
        var missing = inTenant(context, () -> takeOver(context, model, hashes));
        if (!missing.isEmpty()) {
            var texts = List.copyOf(missing.values());
            var vectors =
                    embeddings.embed(context, id(), Embedding.Task.QUERY, texts).vectors();
            var hashesInOrder = List.copyOf(missing.keySet());
            inTenant(context, () -> {
                for (var index = 0; index < texts.size(); index++) {
                    keep(context, model, hashesInOrder.get(index), texts.get(index), vectors.get(index));
                }
                return null;
            });
        }
        return new Embeddings(model, positions);
    }

    /**
     * Takes over for this document the vectors the organization's other documents keep of the same texts.
     *
     * @return the texts no document of the organization has a vector of, by their hash
     */
    private Map<String, String> takeOver(StepContext context, String model, Map<String, String> texts) {
        var kept = new HashMap<String, Boolean>();
        jdbc.sql("""
                        select distinct text_hash from position_description_vectors
                        where tenant_id = :organization and model = :model and text_hash in (:hashes)""")
                .param("organization", context.organizationId())
                .param("model", model)
                .param("hashes", texts.keySet())
                .query(String.class)
                .list()
                .forEach(hash -> kept.put(hash, true));
        jdbc.sql("""
                        insert into position_description_vectors
                            (tenant_id, document_id, text_hash, model, description, embedding)
                        select distinct on (text_hash) tenant_id, :document, text_hash, model, description, embedding
                        from position_description_vectors
                        where tenant_id = :organization and model = :model and text_hash in (:hashes)
                        order by text_hash, created_at
                        on conflict do nothing""")
                .param("document", context.documentId())
                .param("organization", context.organizationId())
                .param("model", model)
                .param("hashes", texts.keySet())
                .update();
        var missing = new LinkedHashMap<String, String>();
        texts.forEach((hash, text) -> {
            if (!kept.containsKey(hash)) {
                missing.put(hash, text);
            }
        });
        return missing;
    }

    private void keep(StepContext context, String model, String hash, String text, float[] vector) {
        jdbc.sql("""
                        insert into position_description_vectors
                            (tenant_id, document_id, text_hash, model, description, embedding)
                        values (?, ?, ?, ?, ?, cast(? as vector))
                        on conflict do nothing""")
                .params(context.organizationId(), context.documentId(), hash, model, text, Vectors.literal(vector))
                .update();
    }

    private <T> T inTenant(StepContext context, java.util.function.Supplier<T> work) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(context.organizationId(), work::get));
    }

    /** @param model that made the vectors, which the search compares with the accounts' of the same model only */
    record Embeddings(String model, List<Embedded> positions) {}

    /** @param textHash of its description, by which its vector is kept with the document */
    record Embedded(int place, String textHash) {}
}
