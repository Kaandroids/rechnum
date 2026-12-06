package de.rechnum.analysis;

import de.rechnum.analysis.LinesOfBusinessSettings.LinesOfBusiness;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.chart.StandardChart;
import de.rechnum.chart.StandardCharts;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;

/**
 * Describes each position for the account search (HyDE, ADR 0053): a text call, without the document, writes for each
 * position what the account it is booked to would say of it, and gives the account's category. The description is what
 * the next steps embed and search the chart with.
 *
 * <p>The prompt and the schema are files under {@code analysis/describe/}, one per version, as the calls that read the
 * document have them.
 */
@Component
class PositionDescribing implements AnalysisStep {

    static final String PROMPT = "describe";

    // As calls A to C: the prompt, the schema, the step and its recorded answers share one version.
    static final int VERSION = 2;

    /** The most positions one call describes (ADR 0053); more go in further calls. */
    static final int MOST_PER_CALL = 30;

    // What of a position is sent: what it is, and what tells an asset from a cost, which goes by the net price of one
    // item (ADR 0053). Not its VAT rate, which says nothing of its account.
    private static final List<String> PARTS = List.of("description", "quantity", "unit", "unitPrice", "amount");

    private final ModelCalls model;
    private final StandardCharts charts;
    private final Prompt prompt;
    private final JsonMapper json;

    PositionDescribing(ModelCalls model, StandardCharts charts, JsonMapper json) {
        this.model = model;
        this.charts = charts;
        this.prompt = Prompt.load(PROMPT, VERSION, json);
        this.json = json;
    }

    @Override
    public String id() {
        return "describe";
    }

    @Override
    public int version() {
        return VERSION;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.AI,
                "Describes each position as its account would, with the lines of business and the counterparty",
                List.of("take"),
                List.of("for each position: a description in one or two sentences", "the account's category"));
    }

    @Override
    public Object run(StepContext context) {
        var taken = json.treeToValue(context.output("take"), InvoiceTaking.Taken.class);
        // Every chart in use is rechnum's SKR 03 or a copy of it, whose categories are the standard's (ADR 0055).
        var categories = categories(charts.skr03(), taken.direction(), taken.kind());
        var described = new ArrayList<Described>();
        for (var call : calls(taken)) {
            var answer = model.ask(context, id(), question(call, taken, categories));
            described.addAll(described(answer, call, categories));
        }
        return new Descriptions(described);
    }

    /**
     * The categories whose accounts are candidates for an invoice of this direction and kind (ADR 0055): an advance
     * payment request's positions are advance payments, a correction's are reductions. A document of another kind, or
     * of none, is taken as an invoice: the gate let it through as one, or a person took it as one.
     */
    static List<StandardChart.Category> categories(StandardChart chart, String direction, @Nullable String kind) {
        var invoiceKind = Arrays.stream(StandardChart.InvoiceKind.values())
                .filter(known -> known.name().equals(kind))
                .findFirst()
                .orElse(StandardChart.InvoiceKind.RECHNUNG);
        return chart.categories().stream()
                .filter(category -> category.invoices().contains(StandardChart.Direction.valueOf(direction))
                        && category.kinds().contains(invoiceKind))
                .toList();
    }

    /**
     * The positions to describe, in calls of at most {@link #MOST_PER_CALL}: those that send the same are one item,
     * described once (ADR 0053). The same description with another quantity or price is another item, as the price of
     * one item may tell an asset from a cost. A position without a description is not described: nothing says what it
     * is, and a person enters its account.
     */
    static List<Call> calls(InvoiceTaking.Taken taken) {
        var items = new LinkedHashMap<Map<String, String>, List<Integer>>();
        for (var position : taken.positions()) {
            var sent = new LinkedHashMap<String, String>();
            for (var part : PARTS) {
                var value = position.parts().get(part);
                if (value != null) {
                    sent.put(part, value);
                }
            }
            if (sent.containsKey("description")) {
                items.computeIfAbsent(sent, item -> new ArrayList<>()).add(position.place());
            }
        }
        var all = items.entrySet().stream()
                .map(item -> new Item(item.getKey(), item.getValue()))
                .toList();
        var calls = new ArrayList<Call>();
        for (var from = 0; from < all.size(); from += MOST_PER_CALL) {
            var to = Math.min(from + MOST_PER_CALL, all.size());
            var others = new ArrayList<String>();
            for (var index = 0; index < all.size(); index++) {
                if (index < from || index >= to) {
                    others.add(all.get(index).parts().get("description"));
                }
            }
            calls.add(new Call(all.subList(from, to), others));
        }
        return calls;
    }

    /**
     * The question of one call. Its answer is recorded by what the sample's positions and rechnum's categories give it,
     * so a sample is described the same with the recorded model whatever the organization's lines of business or a
     * corrected counterparty.
     */
    ModelQuestion question(Call call, InvoiceTaking.Taken taken, List<StandardChart.Category> categories) {
        var positions = new ArrayList<Map<String, Object>>();
        for (var index = 0; index < call.items().size(); index++) {
            var position = new LinkedHashMap<String, Object>();
            position.put("id", index + 1);
            position.putAll(call.items().get(index).parts());
            positions.add(position);
        }
        var described = new LinkedHashMap<String, @Nullable Object>();
        described.put(
                "categories",
                // In a fixed order, as all of it: the same input is always the same text, and is recorded as one.
                categories.stream()
                        .map(category -> new Offered(category.code(), category.name()))
                        .toList());
        described.put("amountsAre", taken.amountsAre());
        described.put("positions", positions);
        described.put("otherPositions", call.others());
        var invoice = new LinkedHashMap<String, @Nullable Object>();
        invoice.put("direction", taken.direction());
        invoice.put("kind", taken.kind());
        invoice.put("counterparty", taken.counterparty());
        var input = new LinkedHashMap<String, @Nullable Object>();
        input.put("invoice", invoice);
        input.put("organization", Map.of("linesOfBusiness", lines(taken.linesOfBusiness())));
        input.putAll(described);
        // Whatever the mapper is set to write: the same input is always the same text.
        var compact = json.writer().without(SerializationFeature.INDENT_OUTPUT);
        var schema = prompt.schema().deepCopy();
        var offered = (ArrayNode) schema.at("/properties/positions/items/properties/category/enum");
        categories.forEach(category -> offered.add(category.code()));
        return new ModelQuestion(
                prompt.name(),
                prompt.version(),
                prompt.instructions(),
                prompt.version(),
                schema,
                new ModelQuestion.Input.Text(compact.writeValueAsString(input), compact.writeValueAsString(described)));
    }

    /** The organization's lines of business as the model reads them, the main one marked. */
    static List<Map<String, Object>> lines(LinesOfBusiness lines) {
        var shown = new ArrayList<Map<String, Object>>();
        for (var index = 0; index < lines.lines().size(); index++) {
            var line = lines.lines().get(index);
            var one = new LinkedHashMap<String, Object>();
            if (line.code() != null) {
                one.put("listed", line.code().name());
            } else {
                one.put("ownWords", line.own());
            }
            one.put("main", lines.main() != null && lines.main() == index);
            shown.add(one);
        }
        return shown;
    }

    /**
     * Each item's entry in the answer's {@code positions}, by the item's {@code id}, counted from 1.
     *
     * @throws ModelAnswerUnusable if the answer has no list of entries, an entry for an item not asked about or twice,
     *     an id that is no whole number, or no entry for an item
     */
    private static Map<Integer, JsonNode> byId(JsonNode answer, int items) {
        if (!answer.path("positions").isArray()) {
            throw new ModelAnswerUnusable("positions is no list");
        }
        var byId = new HashMap<Integer, JsonNode>();
        for (var one : answer.get("positions")) {
            var id = one.path("id");
            if (!id.isIntegralNumber() || id.asInt() < 1 || id.asInt() > items || byId.put(id.asInt(), one) != null) {
                throw new ModelAnswerUnusable("A position answered twice, or one not asked about");
            }
        }
        if (byId.size() != items) {
            throw new ModelAnswerUnusable("A position not answered");
        }
        return byId;
    }

    /**
     * Each position of the call with what the answer says of its item.
     *
     * @throws ModelAnswerUnusable if the answer leaves out an item, describes one twice or one not asked for, gives an
     *     empty description or a category not offered: a position is never left with half an answer
     */
    static List<Described> described(JsonNode answer, Call call, List<StandardChart.Category> categories) {
        var offered = new HashSet<String>();
        categories.forEach(category -> offered.add(category.code()));
        var byItem = byId(answer, call.items().size());
        for (var one : byItem.values()) {
            if (one.path("description").asString("").isBlank()) {
                throw new ModelAnswerUnusable("A position without a description");
            }
            if (!offered.contains(one.path("category").asString(""))) {
                throw new ModelAnswerUnusable("A category not offered");
            }
        }
        var described = new ArrayList<Described>();
        for (var index = 0; index < call.items().size(); index++) {
            var one = byItem.get(index + 1);
            for (var place : call.items().get(index).places()) {
                described.add(new Described(
                        place,
                        one.get("description").asString().strip(),
                        one.get("category").asString()));
            }
        }
        return described;
    }

    /**
     * What one call describes, and what else the invoice charges for.
     *
     * @param others the descriptions of the items other calls describe
     */
    record Call(List<Item> items, List<String> others) {}

    /**
     * Positions that send the same, described once.
     *
     * @param parts as sent, by {@link #PARTS}; values as data, such as {@code 899.00}
     * @param places of the positions that send them
     */
    record Item(Map<String, String> parts, List<Integer> places) {}

    /** A category as the model is offered it. */
    record Offered(String code, String name) {}

    /** The described positions, by their place; one without a description is not among them. */
    record Descriptions(List<Described> positions) {}

    /**
     * @param place in call C's list, as the run took it
     * @param description as its account would describe it, what the next steps search the chart with
     * @param category the code of the category its account is searched in first
     */
    record Described(int place, String description, String category) {}
}
