package de.rechnum.analysis;

import de.rechnum.chart.StandardChart;
import de.rechnum.chart.StandardCharts;
import de.rechnum.invoice.PositionAccounts;
import de.rechnum.tenancy.RowLevelSecurity;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * The account assignment's step "candidates" (ADR 0053): for each described position, the ten accounts of the chart in
 * use nearest to its description: the seven nearest of the position's category and the three nearest of the other
 * categories the invoice's direction and kind offer, so a wrong category still leaves the right account a chance; fewer
 * in the category leave more places to the others. An account the copy in use does not use is never one, nor, for a
 * small business, an automatic account (#539), and no accounts are added by hand. The accounts' vectors are made first
 * where the chart has none yet.
 */
@Component
class CandidateSearch implements AnalysisStep {

    /** How many candidates a position gets (ADR 0053). */
    static final int CANDIDATES = 10;

    /** How many of them come from the position's own category, at most. */
    static final int OF_THE_CATEGORY = 7;

    /** How many accounts people chose for similar positions join them, at most (ADR 0053). */
    static final int EARLIER = 3;

    /**
     * How alike two positions' descriptions are to count as the same kind of position, as cosine similarity. Measured
     * on the samples' descriptions with the real model (#460): from 0.86 up, nearly every pair is booked to the same
     * account (copy paper and office supplies 0.97, two electricians' services 0.87); below it, positions booked apart
     * come close (an office chair over 800 euros and furniture under it 0.85, furniture and its assembly 0.80).
     */
    static final double ALIKE = 0.86;

    private final PositionAccounts positionAccounts;

    private final AccountVectors vectors;
    private final EmbeddingCalls embeddings;
    private final StandardCharts standards;
    private final ChartCopies copies;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final JsonMapper json;

    CandidateSearch(
            AccountVectors vectors,
            PositionAccounts positionAccounts,
            EmbeddingCalls embeddings,
            StandardCharts standards,
            ChartCopies copies,
            RowLevelSecurity rowLevelSecurity,
            PlatformTransactionManager transactions,
            JsonMapper json) {
        this.vectors = vectors;
        this.positionAccounts = positionAccounts;
        this.embeddings = embeddings;
        this.standards = standards;
        this.copies = copies;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = new TransactionTemplate(transactions);
        this.json = json;
    }

    @Override
    public String id() {
        return "candidates";
    }

    @Override
    public int version() {
        return 3;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                StepDescription.Kind.EXTERNAL_SERVICE,
                "Finds the ten accounts of the chart in use nearest to each description: seven of its category, three of"
                        + " the others the invoice offers, no automatic account for a small business; and up to three a"
                        + " person chose for a similar position of the same counterparty, read from the organization's"
                        + " other invoices",
                List.of("take", "describe", "embed"),
                List.of(
                        "for each position: up to thirteen candidate accounts, the ten nearest first and up to three a"
                                + " person chose for a similar position of the same counterparty, each with where it"
                                + " came from and its similarity",
                        "the vectors of the chart's accounts, made once for each text"));
    }

    // It reads the chart in use and its copy's accounts, which change without the run.
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public Object run(StepContext context) {
        var taken = json.treeToValue(context.output("take"), InvoiceTaking.Taken.class);
        var described = json.treeToValue(context.output("describe"), PositionDescribing.Descriptions.class);
        var embedded = json.treeToValue(context.output("embed"), DescriptionEmbedding.Embeddings.class);
        var model = embedded.model();
        // Every chart in use is rechnum's SKR 03 or a copy of it (ADR 0055).
        var chart = standards.skr03();
        var copyId = taken.chart().copy() == null ? null : taken.chart().copy().id();
        var offered = PositionDescribing.categories(chart, taken.direction(), taken.kind()).stream()
                .map(StandardChart.Category::code)
                .toList();

        embedStandard(context, chart, model);
        var ofTheCopy = new ArrayList<String>();
        var unused = new ArrayList<String>();
        if (copyId != null) {
            embedCopy(context, copyId, model, ofTheCopy, unused);
        }
        // Never a candidate: an account the copy does not use, and for a small business, which deducts no input tax
        // (§ 19 UStG, ADR 0066), an automatic account, which claims it by itself (#539). A copy keeps the standard's
        // automatic accounts.
        var never = new LinkedHashSet<String>(unused);
        if (taken.smallBusiness()) {
            chart.accounts().stream()
                    .filter(StandardChart.Account::automatic)
                    .forEach(account -> never.add(account.number()));
        }
        var excluded = List.copyOf(never);

        var hashes = new HashMap<Integer, String>();
        embedded.positions().forEach(position -> hashes.put(position.place(), position.textHash()));
        var positions = new ArrayList<Candidates>();
        inTenant(context, () -> {
            var earlier = positionAccounts.earlierChoices(
                    context.organizationId(), context.documentId(), taken.counterpartyVatId(), taken.counterparty());
            // Each description compared with every earlier one at once: one query for the invoice, not one a position.
            var likeness = vectors.likeness(
                    context.documentId(),
                    model,
                    List.copyOf(hashes.values()),
                    earlier.stream()
                            .map(PositionAccounts.EarlierChoice::documentId)
                            .toList(),
                    earlier.stream()
                            .map(PositionAccounts.EarlierChoice::descriptionHash)
                            .toList());
            var standard = new HashSet<String>();
            chart.accounts().forEach(account -> standard.add(account.number()));
            // One the chart in use has and uses, whatever its category: a person may choose one no search finds.
            Predicate<String> usable =
                    number -> !never.contains(number) && (standard.contains(number) || ofTheCopy.contains(number));
            for (var position : described.positions()) {
                var hash = hashes.get(position.place());
                if (hash == null || !vectors.hasDescription(context.documentId(), model, hash)) {
                    // Gone with another document as this one took it over, or never made: no candidates is no answer.
                    throw new IllegalStateException("No vector of the description of position " + position.place());
                }
                var own = List.of(position.category());
                var others = offered.stream()
                        .filter(code -> !code.equals(position.category()))
                        .toList();
                var found = new ArrayList<Candidate>();
                for (var near : vectors.nearest(
                        chart, copyId, ofTheCopy, excluded, context.documentId(), model, hash, own, OF_THE_CATEGORY)) {
                    found.add(candidate(near, Source.CATEGORY));
                }
                for (var near : vectors.nearest(
                        chart,
                        copyId,
                        ofTheCopy,
                        excluded,
                        context.documentId(),
                        model,
                        hash,
                        others,
                        CANDIDATES - found.size())) {
                    found.add(candidate(near, Source.OTHER_CATEGORY));
                }
                var learnt = learnt(earlier, likeness.getOrDefault(hash, Map.of()), usable);
                var distances = new HashMap<String, Double>();
                vectors.of(chart, copyId, ofTheCopy, excluded, context.documentId(), model, hash, learnt)
                        .forEach(near -> distances.put(near.number(), near.distance()));
                for (var number : learnt) {
                    // Found by the search too: one candidate, marked as the earlier choice it also is. One of a
                    // category no invoice searches has no vector: no similarity to show, offered all the same.
                    found.removeIf(each -> each.number().equals(number));
                    found.add(candidate(
                            new AccountVectors.Near(number, distances.getOrDefault(number, 1.0)), Source.EARLIER));
                }
                positions.add(new Candidates(position.place(), found));
            }
            return null;
        });
        return new Found(positions);
    }

    // The standard's accounts without a vector yet: once for each version and text, in calls Google takes.
    private void embedStandard(StepContext context, StandardChart chart, String model) {
        var missing = inTenant(context, () -> vectors.missingOfStandard(chart, model));
        embed(context, missing, (numbers, texts, made) -> vectors.keepOfStandard(chart, model, numbers, texts, made));
    }

    private void embedCopy(
            StepContext context, UUID copyId, String model, List<String> ofTheCopy, List<String> unused) {
        var searched = AccountVectors.searched(standards.skr03());
        var missing = inTenant(context, () -> {
            var changed = new LinkedHashMap<String, AccountVectors.Text>();
            for (var account : copies.accountsOf(context.organizationId(), copyId)) {
                if (account.unused()) {
                    unused.add(account.number());
                    ofTheCopy.add(account.number());
                } else if (account.changed() || account.own()) {
                    // The standard's vector no longer stands for it; the copy's only where the account is searched.
                    ofTheCopy.add(account.number());
                    if (searched.contains(account.category())) {
                        var text = AccountVectors.text(account.name(), account.description(), account.fitsFor());
                        changed.put(
                                account.number(),
                                new AccountVectors.Text(account.category(), text, Vectors.hash(text)));
                    }
                }
            }
            return vectors.missingOfCopy(context.organizationId(), copyId, model, changed);
        });
        embed(
                context,
                missing,
                (numbers, texts, made) ->
                        vectors.keepOfCopy(context.organizationId(), copyId, model, numbers, texts, made));
    }

    private void embed(StepContext context, Map<String, AccountVectors.Text> missing, Keep keep) {
        var numbers = List.copyOf(missing.keySet());
        for (var from = 0; from < numbers.size(); from += Embedding.MOST_PER_CALL) {
            var batch = numbers.subList(from, Math.min(from + Embedding.MOST_PER_CALL, numbers.size()));
            var made = embeddings
                    .embed(
                            context,
                            id(),
                            Embedding.Task.DOCUMENT,
                            batch.stream()
                                    .map(number -> missing.get(number).text())
                                    .toList())
                    .vectors();
            inTenant(context, () -> {
                keep.keep(batch, batch.stream().map(missing::get).toList(), made);
                return null;
            });
        }
    }

    /**
     * The accounts people chose for the positions most like this one, of the same counterparty and alike enough, that
     * the chart in use has and uses: the most alike first, each once, at most {@link #EARLIER}.
     *
     * @param likeness each earlier position's similarity to this one's description, by its index in {@code earlier}
     */
    static List<String> learnt(
            List<PositionAccounts.EarlierChoice> earlier, Map<Integer, Double> likeness, Predicate<String> usable) {
        var best = new LinkedHashMap<String, Double>();
        likeness.forEach((index, similarity) -> {
            var account = earlier.get(index).account();
            if (similarity >= ALIKE && usable.test(account)) {
                best.merge(account, similarity, Math::max);
            }
        });
        return best.entrySet().stream()
                .sorted(Map.Entry.<String, Double>comparingByValue().reversed())
                .limit(EARLIER)
                .map(Map.Entry::getKey)
                .toList();
    }

    private static Candidate candidate(AccountVectors.Near near, Source source) {
        return new Candidate(
                near.number(), source, BigDecimal.valueOf(1 - near.distance()).setScale(4, RoundingMode.HALF_UP));
    }

    private <T> @Nullable T inTenant(StepContext context, Supplier<T> work) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(context.organizationId(), work::get));
    }

    @FunctionalInterface
    private interface Keep {
        void keep(List<String> numbers, List<AccountVectors.Text> texts, List<float[]> made);
    }

    /** Where a candidate came from, which the choice and a person reading "Warum?" are told (ADR 0053). */
    enum Source {
        /** One of the seven nearest of the position's own category. */
        CATEGORY,
        /** One of the nearest of the other categories the invoice offers. */
        OTHER_CATEGORY,
        /** One a person chose for a similar position of the same counterparty (ADR 0053). */
        EARLIER
    }

    /** @param similarity the cosine similarity of the account and the description, 1 for the same */
    record Candidate(String number, Source source, BigDecimal similarity) {}

    /** @param place in call C's list, as the run took it */
    record Candidates(int place, List<Candidate> candidates) {}

    /** The described positions' candidates; a position without a description has none. */
    record Found(List<Candidates> positions) {}
}
