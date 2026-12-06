package de.rechnum.analysis;

import de.rechnum.invoice.Invoices;
import de.rechnum.tenancy.RowLevelSecurity;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * The account assignment's first step (ADR 0053): the invoice as the run starts from it, with what of the organization
 * the assignment depends on. A later step's answer is applied to a position only if the position still stands as taken
 * here, so an answer that comes after a person's change is not applied.
 */
@Component
class InvoiceTaking implements AnalysisStep {

    // Until rechnum knows an invoice's direction, every invoice is incoming, as for the tax case (ADR 0050, 0053):
    // its direction comes with the check whether it is addressed to the organization (#443). A Gutschrift is the
    // exception: call A reads it as a self-billing credit note (§ 14 Abs. 2 UStG), which the customer writes, so the
    // organization that receives one is the one who sold (ADR 0057).
    static final String INCOMING = "INCOMING";

    static final String OUTGOING = "OUTGOING";

    // A position's parts by their place in call C's list, as positions[2].amount (ADR 0052).
    private final Invoices invoices;
    private final ChartSettings charts;
    private final LinesOfBusinessSettings linesOfBusiness;
    private final TaxIdSettings taxIds;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    InvoiceTaking(
            Invoices invoices,
            ChartSettings charts,
            LinesOfBusinessSettings linesOfBusiness,
            TaxIdSettings taxIds,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction) {
        this.invoices = invoices;
        this.charts = charts;
        this.linesOfBusiness = linesOfBusiness;
        this.taxIds = taxIds;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    @Override
    public String id() {
        return "take";
    }

    @Override
    public int version() {
        return 6;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                StepDescription.Kind.CODE,
                "Takes the invoice as it stands, with the chart in use, the lines of business and whether the"
                        + " organization is a small business",
                List.of(),
                List.of(
                        "positions by their place, and whether their amounts are net or gross",
                        "the kind of invoice, counterparty and its VAT ID, tax case and where its sender is",
                        "chart, lines of business and whether the organization is a small business (§ 19 UStG)"));
    }

    // It reads the invoice and the organization's settings, which change without the run.
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public Object run(StepContext context) {
        // One transaction for all of it: the invoice and the settings as they stood together.
        return transaction.execute(status -> rowLevelSecurity.inTenant(context.organizationId(), () -> {
            var invoice = invoices.standing(context.organizationId(), context.documentId())
                    // Deleted with its document meanwhile, and the run with it: nothing of this attempt is kept.
                    .orElseThrow(() -> new IllegalStateException("The invoice is gone"));
            var chart = charts.inUse(context.organizationId());
            var inputs = inputs(invoice);
            return new Taken(
                    invoice.id(),
                    direction(inputs.kind()),
                    inputs.kind(),
                    inputs.counterparty(),
                    inputs.counterpartyVatId(),
                    inputs.taxCase(),
                    inputs.senderPlace(),
                    inputs.onlyRate(),
                    inputs.amountsAre(),
                    chart,
                    linesOfBusiness.read(context.organizationId()),
                    taxIds.read(context.organizationId()).smallBusiness(),
                    inputs.positions());
        }));
    }

    /** Which side of the sale the organization is on, by the kind of invoice, until rechnum knows more (#443). */
    static String direction(@Nullable String kind) {
        return "GUTSCHRIFT".equals(kind) ? OUTGOING : INCOMING;
    }

    /** What of the invoice its accounts depend on. */
    static Inputs inputs(Invoices.Standing invoice) {
        return new Inputs(
                invoice.values().get("document.kind"),
                invoice.values().get("sender.name"),
                invoice.values().get("sender.vatId"),
                invoice.taxCase(),
                invoice.senderPlace(),
                onlyRate(invoice.values()),
                invoice.values().get("amountsAre"),
                positions(invoice.values()));
    }

    /**
     * The hash a run is queued with, of the invoice's inputs and the organization's settings the assignment reads: the
     * chart in use, the lines of business and whether it is a small business (#538). A changed setting is not a reason
     * of its own to assign an invoice again; it counts when the invoice changes or a person asks.
     */
    String hash(UUID organizationId, Invoices.Standing invoice, JsonMapper json) {
        var chart = charts.inUse(organizationId);
        var lines = linesOfBusiness.read(organizationId);
        // What the proposals depend on, not how it is named or ordered: the copy by its id, the lines as a set and
        // the main one.
        var named = lines.lines().stream()
                .map(line -> line.code() == null
                        ? "\"" + line.own() + "\""
                        : line.code().name())
                .toList();
        return hash(
                new Settled(
                        inputs(invoice),
                        chart.chart() == null ? null : chart.chart().name(),
                        chart.copy() == null ? null : chart.copy().id(),
                        named.stream().sorted().toList(),
                        lines.main() == null ? null : named.get(lines.main()),
                        taxIds.read(organizationId).smallBusiness()),
                json);
    }

    /** An invoice's inputs with the settings its accounts depend on, as they are hashed together. */
    record Settled(
            Inputs inputs,
            @Nullable String chart,
            @Nullable UUID copy,
            List<String> linesOfBusiness,
            @Nullable String mainLine,
            boolean smallBusiness) {}

    /**
     * The hash of what a run is queued with: an invoice whose inputs hash the same as its last assignment's needs no
     * new one. Its positions' parts are in their fields' order, so the same inputs are always the same text.
     */
    static String hash(Object inputs, JsonMapper json) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest(json.writeValueAsString(inputs).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }

    // The invoice's rate when it has one only, which a position that prints none is taxed at, as the positions' checks
    // take it (PositionNormalisation): a single-rate invoice often prints its rate in the totals alone.
    private static @Nullable String onlyRate(Map<String, String> values) {
        var rates = values.keySet().stream()
                .filter(field -> field.matches("amounts\\.rates\\[\\d+]\\.rate"))
                .toList();
        return rates.size() == 1 ? values.get(rates.getFirst()) : null;
    }

    /** Each position by its place, with its parts as data; a removed one has none and is not among them. */
    private static List<Position> positions(Map<String, String> values) {
        return Invoices.positions(values).entrySet().stream()
                .map(position -> new Position(position.getKey(), position.getValue()))
                .toList();
    }

    /**
     * What of an invoice its accounts depend on: its kind, which sets the categories its positions are booked in (an
     * advance payment, a correction), its positions, whether their amounts are net or gross, which tells an asset from
     * a cost, the counterparty that learning goes by, and the tax case and where the sender is, which set the booking
     * key (ADR 0053, 0055).
     */
    record Inputs(
            @Nullable String kind,
            @Nullable String counterparty,
            @Nullable String counterpartyVatId,
            @Nullable String taxCase,
            @Nullable String senderPlace,
            @Nullable String onlyRate,
            @Nullable String amountsAre,
            List<Position> positions) {}

    /**
     * @param direction {@value #INCOMING} until rechnum knows it; {@value #OUTGOING} for a self-billing credit note
     * @param kind as call A read it, such as {@code RECHNUNG}; null if it read none
     * @param counterparty the sender of an incoming invoice, by name; null if it is not on the document
     * @param counterpartyVatId its VAT ID as data, by which learning knows it first; null if it is not on the document
     * @param taxCase as TaxCases names it; null without call B's values
     * @param senderPlace where the sender is for its tax, as the tax case's reason names it, which the booking key of a
     *     reverse charge follows; null without call B's values
     * @param onlyRate the invoice's rate when it has one only, which a position that prints none is taxed at; null
     *     otherwise
     * @param amountsAre whether the positions' amounts are {@code NET}, {@code GROSS} or {@code NOT_PRINTED}, as call C
     *     read it or a person corrected it; null without call C's values
     */
    record Taken(
            UUID invoice,
            String direction,
            @Nullable String kind,
            @Nullable String counterparty,
            @Nullable String counterpartyVatId,
            @Nullable String taxCase,
            @Nullable String senderPlace,
            @Nullable String onlyRate,
            @Nullable String amountsAre,
            ChartSettings.OrganizationChart chart,
            LinesOfBusinessSettings.LinesOfBusiness linesOfBusiness,
            boolean smallBusiness,
            List<Position> positions) {}

    /**
     * @param place in call C's list, which a person's corrections keep (ADR 0052)
     * @param parts such as {@code description} and {@code amount}, as data
     */
    record Position(int place, Map<String, String> parts) {}
}
