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

/**
 * The account assignment's step "choose" (ADR 0053): a text call takes up to {@value #MOST_PER_CALL} positions with
 * their candidates, the invoice's tax case and what the organization does, and gives for each the account, its
 * confidence and the reason; more positions go in further calls. An account that is none of the position's candidates
 * is kept as the model gave it and marked: a doubt, never replaced by another (ADR 0053). A position without an account
 * needs a person.
 *
 * <p>The prompt and the schema are files under {@code analysis/choose/}, one per version, as for the other calls.
 */
@Component
class AccountChoosing implements AnalysisStep {

    static final String ID = "choose";
    static final String PROMPT = "choose";

    // As for the other calls: the prompt, the schema, the step and its recorded answers share one version.
    static final int VERSION = 1;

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
                List.of(
                        "for each position: the account, the model's confidence and the reason",
                        "whether the account is none of the candidates: a doubt, never replaced"));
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
            chosen.addAll(chosen(answer, call, accounts));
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
                prompt.schema(),
                new ModelQuestion.Input.Text(compact.writeValueAsString(input), compact.writeValueAsString(recorded)));
    }

    /**
     * Each position of the call with what the answer says of its item. Without an account, its confidence is none: what
     * the organization's thresholds judge is how sure the model is of an account.
     *
     * @param chart the accounts of the chart in use the organization uses, by number: an account outside the candidates
     *     is looked for among them, and an account's own tax read from them
     * @throws ModelAnswerUnusable if the answer leaves out an item, chooses for one twice or for one not asked for,
     *     gives no reason, a confidence not from 0 to 100, or an account that is no four-digit number: a position is
     *     never left with half an answer
     */
    static List<Chosen> chosen(JsonNode answer, Call call, Map<String, Account> chart) {
        var byItem = PositionAnswers.byId(answer, call.items().size());
        for (var one : byItem.values()) {
            if (one.path("reason").asString("").isBlank()) {
                throw new ModelAnswerUnusable("A choice without a reason");
            }
            var confidence = one.path("confidence");
            if (!confidence.isIntegralNumber() || confidence.asInt() < 0 || confidence.asInt() > 100) {
                throw new ModelAnswerUnusable("A confidence not from 0 to 100");
            }
            var account = one.path("account");
            if (!account.isNull() && !(account.isString() && account.asString().matches("\\d{4}"))) {
                throw new ModelAnswerUnusable("An account that is no four-digit number");
            }
        }
        var chosen = new ArrayList<Chosen>();
        for (var index = 0; index < call.items().size(); index++) {
            var one = byItem.get(index + 1);
            var item = call.items().get(index);
            var account =
                    one.get("account").isNull() ? null : one.get("account").asString();
            var offered = account != null
                    && item.candidates().stream()
                            .anyMatch(candidate -> candidate.account().number().equals(account));
            for (var place : call.places().get(index)) {
                chosen.add(new Chosen(
                        place,
                        account,
                        account == null ? 0 : one.get("confidence").asInt(),
                        one.get("reason").asString().strip(),
                        account != null && !offered,
                        account == null || chart.containsKey(account),
                        account != null
                                && chart.containsKey(account)
                                && chart.get(account).automatic()));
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
     * @param account the number the model gave; null if none of the candidates fits, which needs a person
     * @param confidence the model's, from 0 to 100, which the organization's thresholds judge (ADR 0041); 0 without an
     *     account
     * @param reason why, in German, which "Warum?" shows (ADR 0053)
     * @param outsideCandidates the account is none of the position's candidates: a doubt, never replaced
     * @param inChart the account is one the organization uses in its chart; false for a number it has no account of, or
     *     one it does not use: a doubt of its own
     * @param automatic the account computes its tax itself (Automatikkonto): it takes no booking key
     */
    record Chosen(
            int place,
            @Nullable String account,
            int confidence,
            String reason,
            boolean outsideCandidates,
            boolean inChart,
            boolean automatic) {}
}
