package de.rechnum.chart;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.HashSet;
import java.util.Locale;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * rechnum's standard charts of accounts, read from the versioned files the backend ships (ADR 0055), checked when the
 * application starts: a wrong file stops it rather than proposing wrong accounts.
 */
@Component
public class StandardCharts {

    private static final String SKR03 = "SKR03";
    private static final int SKR03_VERSION = 2;

    private final StandardChart skr03;

    /** Reads the current versions, as the application does; for a tool or a test that runs without it. */
    public StandardCharts(JsonMapper json) {
        this.skr03 = read(json, SKR03, SKR03_VERSION);
    }

    /** The current version of rechnum's SKR 03, the one chart organizations can choose for now (ADR 0055). */
    public StandardChart skr03() {
        return skr03;
    }

    /** The file of a chart's version: {@code charts/skr03-v1.json}. */
    static String path(String name, int version) {
        return "charts/%s-v%d.json".formatted(name.toLowerCase(java.util.Locale.ROOT), version);
    }

    /**
     * @throws IllegalStateException if the file is not the chart and version it is named for, or not built as an
     *     account search can rely on
     */
    static StandardChart read(JsonMapper json, String name, int version) {
        var path = path(name, version);
        // Strict: a key misspelled would be read as nothing, such as an automatic account as not automatic.
        var strict = json.rebuild()
                .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .enable(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES)
                .enable(DeserializationFeature.FAIL_ON_NULL_CREATOR_PROPERTIES)
                .build();
        StandardChart chart;
        try (var file = new ClassPathResource(path).getInputStream()) {
            chart = strict.readValue(file, StandardChart.class);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (JacksonException e) {
            throw new IllegalStateException(path + " is not built as a chart: " + e.getOriginalMessage(), e);
        }
        if (!chart.name().equals(name) || chart.version() != version) {
            throw new IllegalStateException(path + " holds " + chart.name() + " version " + chart.version());
        }
        check(chart, path);
        return chart;
    }

    /** @throws IllegalStateException if the chart is not built as an account search can rely on */
    static void check(StandardChart chart, String path) {
        if (chart.version() < 1) {
            throw new IllegalStateException(path + " has no version");
        }
        var categories = new HashSet<String>();
        for (var category : chart.categories()) {
            if (!categories.add(category.code())) {
                throw new IllegalStateException(path + ": category " + category.code() + " twice");
            }
            if (category.name().isBlank()) {
                throw new IllegalStateException(path + ": category " + category.code() + " has no name");
            }
            if (category.invoices().isEmpty() != category.kinds().isEmpty()) {
                // Candidates for some invoices of no kind, or of some kinds in no direction: for none either way.
                throw new IllegalStateException(
                        path + ": category " + category.code() + " has directions without kinds, or kinds without");
            }
        }
        for (var direction : StandardChart.Direction.values()) {
            for (var kind : StandardChart.InvoiceKind.values()) {
                if (chart.categories().stream()
                        .noneMatch(category -> category.invoices().contains(direction)
                                && category.kinds().contains(kind))) {
                    // Every run of such an invoice would be offered no category to describe its positions in.
                    throw new IllegalStateException(path + " proposes no account for a " + kind + " "
                            + direction.name().toLowerCase(Locale.ROOT));
                }
            }
        }
        if (chart.accounts().isEmpty()) {
            throw new IllegalStateException(path + " has no accounts");
        }
        var numbers = new HashSet<String>();
        for (var account : chart.accounts()) {
            if (!account.number().matches("\\d{4}")) {
                fail(path, account, "no four-digit number");
            }
            if (!numbers.add(account.number())) {
                fail(path, account, "a number twice");
            }
            if (!categories.contains(account.category())) {
                fail(path, account, "no category of the chart");
            }
            if (account.name().isBlank() || account.description().isBlank()) {
                fail(path, account, "no name or description");
            }
            if (!written(account.name())
                    || !written(account.description())
                    || !account.fitsFor().stream().allMatch(StandardCharts::written)
                    || !account.notFor().stream().allMatch(StandardCharts::written)) {
                // As a person's texts are kept: a copy compares what a person saves with the standard's, and an
                // account saved unedited must stay the standard's.
                fail(path, account, "a text not written as kept");
            }
            if (account.name().strip().endsWith("-")) {
                // As AutoFin's source cut a few at a comma (#471).
                fail(path, account, "a name cut off");
            }
            if (account.fitsFor().isEmpty() || account.notFor().isEmpty()) {
                fail(path, account, "no examples");
            }
        }
    }

    // Single spaces, none at the ends.
    private static boolean written(String text) {
        return text.equals(text.strip()) && !text.contains("  ");
    }

    private static void fail(String path, StandardChart.Account account, String what) {
        throw new IllegalStateException(path + ": account " + account.number() + " has " + what);
    }
}
