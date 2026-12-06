package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.chart.StandardCharts;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The account assignment's step "choose" (ADR 0053): a text call takes up to {@value #MOST_PER_CALL} positions with
 * their candidates, the invoice's tax case and what the organization does, and gives for each the account, its
 * confidence and the reason; more positions go in further calls. The account is one of the position's candidates or
 * none, as each call's schema allows nothing else (ADR 0068); a position without an account needs a person.
 *
 * <p>The prompt and the schema are files under {@code analysis/choose/}, one per version, as for the other calls; the
 * schema is the frame each call's is made from.
 */
@Component
class AccountChoosing implements AnalysisStep {

    static final String ID = "choose";
    static final String PROMPT = "choose";

    // As for the other calls: the prompt, the schema, the step and its recorded answers share one version.
    static final int VERSION = 3;

    /** The most positions one call chooses for (ADR 0053); more go in further calls. */
    static final int MOST_PER_CALL = 30;

    // What of a position is sent as read: what tells what it is, how much, and how it is taxed.
    private static final List<String> PRINTED =
            List.of("description", "quantity", "unit", "unitPrice", "amount", "rate");

    private final ModelCalls model;
    private final StandardCharts standards;
    private final ChartCopies copies;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final Prompt prompt;
    private final JsonMapper json;

    AccountChoosing(
            ModelCalls model,
            StandardCharts standards,
            ChartCopies copies,
            RowLevelSecurity rowLevelSecurity,
            PlatformTransactionManager transactions,
            JsonMapper json) {
        this.model = model;
        this.standards = standards;
        this.copies = copies;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = new TransactionTemplate(transactions);
        this.prompt = Prompt.load(PROMPT, VERSION, json);
        this.json = json;
    }

    @Override
    public String id() {
        return ID;
    }

    @Override
    public int version() {
        return VERSION;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.AI,
                "Chooses each position's account among its candidates, with the tax case and the lines of business",
                List.of("take", "describe", "candidates"),
                List.of("for each position: one of its candidates or none, the model's confidence and the reason"));
    }

    // The candidates' texts are the chart's in use, which a copy changes without the run.
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public Object run(StepContext context) {
        var taken = json.treeToValue(context.output("take"), InvoiceTaking.Taken.class);
        var accounts = transaction.execute(
                status -> rowLevelSecurity.inTenant(context.organizationId(), () -> accounts(context, taken)));
        var described = json.treeToValue(context.output("describe"), PositionDescribing.Descriptions.class);
        var found = json.treeToValue(context.output("candidates"), CandidateSearch.Found.class);
        var chosen = new ArrayList<Chosen>();
        for (var call : calls(taken, described, found, accounts)) {
            var answer = model.ask(context, id(), question(call, taken));
            chosen.addAll(chosen(answer, call));
        }
        return new Choices(chosen);
    }

    /**
     * The accounts of the chart in use as the choice reads them, by number: the standard's, or the copy's but for the
     * ones it does not use.
     */
    private Map<String, Account> accounts(StepContext context, InvoiceTaking.Taken taken) {
        var accounts = new HashMap<String, Account>();
        var copy = taken.chart().copy();
        if (copy == null) {
            // Every standard in use is rechnum's SKR 03 (ADR 0055).
            standards.skr03().accounts().forEach(account -> accounts.put(account.number(), Account.of(account)));
        } else {
            accounts.putAll(used(copies.accountsOf(context.organizationId(), copy.id())));
        }
        return accounts;
    }

    /** A copy's accounts the organization uses, by number: one it does not use is never chosen. */
    static Map<String, Account> used(List<ChartCopies.ChartAccount> copy) {
        var accounts = new HashMap<String, Account>();
        copy.stream()
                .filter(account -> !account.unused())
                .forEach(account -> accounts.put(account.number(), Account.of(account)));
        return accounts;
    }

    /**
     * The positions to choose for, in calls of at most {@link #MOST_PER_CALL}: positions that send the same are one
     * item, chosen for once, as they were described once. A position without candidates is not among them; a candidate
     * the chart in use no longer has, as an own account removed since the search, is left out.
     *
     * @throws IllegalStateException if none of a position's candidates is an account of the chart in use: the model
     *     would be asked to choose among none
     */
    static List<Call> calls(
            InvoiceTaking.Taken taken,
            PositionDescribing.Descriptions described,
            CandidateSearch.Found candidates,
            Map<String, Account> accounts) {
        var printed = new HashMap<Integer, Map<String, String>>();
        for (var position : taken.positions()) {
            var parts = new LinkedHashMap<String, String>();
            for (var part : PRINTED) {
                var value = position.parts().get(part);
                if (value != null) {
                    parts.put(part, value);
                }
            }
            printed.put(position.place(), parts);
        }
        var meanings = new HashMap<Integer, PositionDescribing.Described>();
        described.positions().forEach(position -> meanings.put(position.place(), position));
        var items = new LinkedHashMap<Item, List<Integer>>();
        for (var position : candidates.positions()) {
            var meaning = meanings.get(position.place());
            if (meaning == null || position.candidates().isEmpty()) {
                continue;
            }
            var offered = new ArrayList<Candidate>();
            for (var candidate : position.candidates()) {
                var account = accounts.get(candidate.number());
                if (account != null) {
                    offered.add(new Candidate(account, candidate.source().name()));
                }
            }
            if (offered.isEmpty()) {
                throw new IllegalStateException(
                        "No candidate of position " + position.place() + " is an account of the chart in use");
            }
            var place = position.place();
            var item =
                    new Item(printed.getOrDefault(place, Map.of()), meaning.description(), meaning.category(), offered);
            items.computeIfAbsent(item, key -> new ArrayList<>()).add(place);
        }
        var all = new ArrayList<Map.Entry<Item, List<Integer>>>(items.entrySet());
        var calls = new ArrayList<Call>();
        for (var from = 0; from < all.size(); from += MOST_PER_CALL) {
            var slice = all.subList(from, Math.min(from + MOST_PER_CALL, all.size()));
            calls.add(new Call(
                    slice.stream().map(Map.Entry::getKey).toList(),
                    slice.stream().map(Map.Entry::getValue).toList()));
        }
        return calls;
    }

    /**
     * The question of one call. Its answer is recorded by what a sample document and the chart give it, without the
     * organization's lines of business or a corrected counterparty, as the description's is.
     */
    ModelQuestion question(Call call, InvoiceTaking.Taken taken) {
        var positions = new ArrayList<Map<String, Object>>();
        for (var index = 0; index < call.items().size(); index++) {
            var item = call.items().get(index);
            var position = new LinkedHashMap<String, Object>();
            position.put("id", index + 1);
            position.put("printed", item.printed());
            position.put("meaning", item.meaning());
            position.put("category", item.category());
            position.put(
                    "candidates",
                    item.candidates().stream()
                            .map(candidate -> {
                                var shown = new LinkedHashMap<String, Object>();
                                shown.put("number", candidate.account().number());
                                shown.put("name", candidate.account().name());
                                shown.put("description", candidate.account().description());
                                shown.put("fitsFor", candidate.account().fitsFor());
                                shown.put("notFor", candidate.account().notFor());
                                shown.put("automatic", candidate.account().automatic());
                                shown.put("source", candidate.source());
                                return shown;
                            })
                            .toList());
            positions.add(position);
        }
        var invoice = new LinkedHashMap<String, @Nullable Object>();
        invoice.put("direction", taken.direction());
        invoice.put("kind", taken.kind());
        invoice.put("taxCase", taken.taxCase());
        invoice.put("amountsAre", taken.amountsAre());
        var recorded = new LinkedHashMap<String, Object>();
        recorded.put("invoice", invoice);
        recorded.put("positions", positions);
        var withCounterparty = new LinkedHashMap<String, @Nullable Object>(invoice);
        withCounterparty.put("counterparty", taken.counterparty());
        var input = new LinkedHashMap<String, Object>();
        input.put("invoice", withCounterparty);
        input.put("organization", Map.of("linesOfBusiness", PositionDescribing.lines(taken.linesOfBusiness())));
        input.put("positions", positions);
        // Whatever the mapper is set to write: the same input is always the same text.
        var compact = json.writer().without(SerializationFeature.INDENT_OUTPUT);
        return new ModelQuestion(
                prompt.name(),
                prompt.version(),
                prompt.instructions(),
                prompt.version(),
                schema(call),
                new ModelQuestion.Input.Text(compact.writeValueAsString(input), compact.writeValueAsString(recorded)));
    }

    /**
     * The answer's schema for one call, made from the prompt's frame: an entry for each item, under its id, whose
     * account is one of the item's candidates or none (ADR 0068). The model cannot answer another account, which the
     * prompt alone would not hold it to.
     */
    JsonNode schema(Call call) {
        var schema = (ObjectNode) prompt.schema().deepCopy();
        var position = schema.remove("$defs").get("position");
        var positions = (ObjectNode) schema.get("properties").get("positions");
        var properties = positions.putObject("properties");
        var required = positions.putArray("required");
        for (var index = 0; index < call.items().size(); index++) {
            var id = String.valueOf(index + 1);
            var one = position.deepCopy();
            var numbers = (ArrayNode)
                    one.get("properties").get("account").get("anyOf").get(0).get("enum");
            call.items()
                    .get(index)
                    .candidates()
                    .forEach(candidate -> numbers.add(candidate.account().number()));
            properties.set(id, one);
            required.add(id);
        }
        return schema;
    }

    /**
     * Each position of the call with what the answer says of its item. Without an account, its confidence is none: what
     * the organization's thresholds judge is how sure the model is of an account.
     *
     * @throws ModelAnswerUnusable if the answer leaves out an item or answers for one not asked about, gives no reason,
     *     a confidence not from 0 to 100, or an account that is none of the item's candidates: the schema forbids it,
     *     and a position is never left with half an answer
     */
    static List<Chosen> chosen(JsonNode answer, Call call) {
        var positions = answer.path("positions");
        if (!positions.isObject() || positions.size() != call.items().size()) {
            throw new ModelAnswerUnusable("A position not answered, or one not asked about");
        }
        var chosen = new ArrayList<Chosen>();
        for (var index = 0; index < call.items().size(); index++) {
            var one = positions.get(String.valueOf(index + 1));
            if (one == null) {
                throw new ModelAnswerUnusable("A position not answered, or one not asked about");
            }
            if (one.path("reason").asString("").isBlank()) {
                throw new ModelAnswerUnusable("A choice without a reason");
            }
            var confidence = one.path("confidence");
            if (!confidence.isIntegralNumber() || confidence.asInt() < 0 || confidence.asInt() > 100) {
                throw new ModelAnswerUnusable("A confidence not from 0 to 100");
            }
            var given = one.path("account");
            Candidate candidate = null;
            if (!given.isNull()) {
                candidate = call.items().get(index).candidates().stream()
                        .filter(offered ->
                                given.isString() && offered.account().number().equals(given.asString()))
                        .findFirst()
                        .orElseThrow(() -> new ModelAnswerUnusable("An account that is none of the candidates"));
            }
            for (var place : call.places().get(index)) {
                chosen.add(new Chosen(
                        place,
                        candidate == null ? null : candidate.account().number(),
                        candidate == null ? 0 : confidence.asInt(),
                        one.get("reason").asString().strip(),
                        candidate != null && candidate.account().automatic()));
            }
        }
        return chosen;
    }

    /** An account as the choice reads it: what it is and is not for, and whether it computes its tax itself. */
    record Account(
            String number,
            String name,
            String description,
            List<String> fitsFor,
            List<String> notFor,
            boolean automatic) {

        static Account of(de.rechnum.chart.StandardChart.Account account) {
            return new Account(
                    account.number(),
                    account.name(),
                    account.description(),
                    account.fitsFor(),
                    account.notFor(),
                    account.automatic());
        }

        static Account of(ChartCopies.ChartAccount account) {
            return new Account(
                    account.number(),
                    account.name(),
                    account.description(),
                    account.fitsFor(),
                    account.notFor(),
                    account.automatic());
        }
    }

    /** @param source where the search found it: of the position's category, or of another */
    record Candidate(Account account, String source) {}

    /** Positions that send the same: read alike, described alike, with the same candidates. */
    record Item(Map<String, String> printed, String meaning, String category, List<Candidate> candidates) {}

    /** @param places of each item's positions, in the items' order */
    record Call(List<Item> items, List<List<Integer>> places) {}

    /** The positions chosen for; one without candidates is not among them. */
    record Choices(List<Chosen> positions) {}

    /**
     * @param place in call C's list, as the run took it
     * @param account the candidate the model chose; null if none of them fits, which needs a person
     * @param confidence the model's, from 0 to 100, which the organization's thresholds judge (ADR 0041); 0 without an
     *     account
     * @param reason why, in German, which "Warum?" shows (ADR 0053)
     * @param automatic the account computes its tax itself (Automatikkonto): it takes no booking key
     */
    record Chosen(int place, @Nullable String account, int confidence, String reason, boolean automatic) {}
}
