package de.rechnum.chart;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.HashSet;
import java.util.stream.Collectors;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * rechnum's standard charts of accounts, read from the versioned files the backend ships (ADR 0055), checked when the
 * application starts: a wrong file stops it rather than proposing wrong accounts.
 */
@Component
public class StandardCharts {

    private static final String SKR03 = "charts/skr03-v1.json";

    private final StandardChart skr03;

    StandardCharts(JsonMapper json) {
        this.skr03 = read(json, SKR03);
    }

    /** The current version of rechnum's SKR 03, the one chart organizations can choose for now (ADR 0055). */
    public StandardChart skr03() {
        return skr03;
    }

    static StandardChart read(JsonMapper json, String path) {
        StandardChart chart;
        try (var file = new ClassPathResource(path).getInputStream()) {
            chart = json.readValue(file, StandardChart.class);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        check(chart, path);
        return chart;
    }

    /** @throws IllegalStateException if the chart is not built as an account search can rely on */
    static void check(StandardChart chart, String path) {
        var categories =
                chart.categories().stream().map(StandardChart.Category::code).collect(Collectors.toSet());
        var numbers = new HashSet<String>();
        for (var account : chart.accounts()) {
            var wrong = !account.number().matches("\\d{4}")
                    ? "no four-digit number"
                    : !numbers.add(account.number())
                            ? "a number twice"
                            : !categories.contains(account.category())
                                    ? "no category of the chart"
                                    : account.name().isBlank()
                                                    || account.description().isBlank()
                                            ? "no name or description"
                                            : account.fitsFor().isEmpty()
                                                            || account.notFor().isEmpty()
                                                    ? "no examples"
                                                    : null;
            if (wrong != null) {
                throw new IllegalStateException(path + ": account " + account.number() + " has " + wrong);
            }
        }
        if (chart.accounts().isEmpty() || chart.version() < 1) {
            throw new IllegalStateException(path + " has no accounts or no version");
        }
    }
}
