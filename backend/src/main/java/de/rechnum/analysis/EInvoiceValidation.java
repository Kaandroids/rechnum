package de.rechnum.analysis;

import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.mustangproject.validator.IrrecoverableValidationError;
import org.mustangproject.validator.ValidationContext;
import org.mustangproject.validator.ValidationResultItem;
import org.mustangproject.validator.XMLValidator;
import org.slf4j.helpers.NOPLogger;

/**
 * Checks an e-invoice's XML against its schema, the rules of EN 16931 and, when the file declares itself an XRechnung,
 * the rules of XRechnung, in either syntax, with Mustang (ADR 0069). It checks the XML alone, never a PDF around it:
 * only the XML counts in law. Mustang parses with settings of its own, so a caller passes only XML that rechnum's
 * hardened parser let through (#572).
 */
final class EInvoiceValidation {

    // Mustang ends each message of a rule set with where the rule came from, "([ID BR-CO-15] from /xslt/…)": its own
    // files, which say nothing to a person who reads the message.
    private static final Pattern SOURCE = Pattern.compile("\\s*\\(\\[ID [^\\]]+] from [^)]*\\)$");

    /**
     * How far a broken rule counts. Only an error makes a file faulty or invalid; a warning is shown as information
     * (ADR 0069), as the rule sets warn of much that is still a correct invoice.
     */
    enum Level {
        ERROR,
        WARNING
    }

    /**
     * A rule the XML broke: the rule's id as its rule set names it (such as {@code BR-CO-15}), none for the schema, and
     * where it broke as an XPath, which Mustang gives instead of a line.
     */
    record Finding(
            Level level,
            @Nullable String rule,
            String message,
            @Nullable String location) {}

    /**
     * The profile the file declares and the rules it broke. Which syntax it is written in comes from its first element,
     * which the hardened parser reads (#572): Mustang says CII of anything it does not know.
     */
    record Result(@Nullable String profile, List<Finding> findings) {

        /** Whether the file broke no rule at the level of an error. */
        boolean valid() {
            return findings.stream().noneMatch(finding -> finding.level() == Level.ERROR);
        }
    }

    private EInvoiceValidation() {}

    static Result validate(String xml) {
        // What Mustang finds comes back in the result, not through its logs, which application.yml turns off (GDPR).
        var context = new ValidationContext(NOPLogger.NOP_LOGGER);
        var validator = new XMLValidator(context);
        validator.setStringContent(xml);
        try {
            validator.validate();
        } catch (IrrecoverableValidationError e) {
            // Mustang stops at a file it cannot go on with, such as one that is no invoice at all, after it recorded
            // why among the results: they say it, so nothing is lost here.
        }
        List<Finding> findings = context.getResults().stream()
                .map(EInvoiceValidation::finding)
                .filter(Objects::nonNull)
                .toList();
        return new Result(context.getProfile(), findings);
    }

    private static @Nullable Finding finding(ValidationResultItem item) {
        Level level = switch (item.getSeverity()) {
            case error, fatal -> Level.ERROR;
            case warning -> Level.WARNING;
            case notice -> null;
            // Mustang itself failed, the invoice need not be wrong: the step fails, visibly, instead of calling a
            // correct invoice invalid.
            case exception -> throw new IllegalStateException("Mustang could not check the XML: " + item.getMessage());
        };
        if (level == null) {
            return null;
        }
        String id = item.getID();
        return new Finding(
                level,
                id == null || id.isBlank() ? null : id,
                SOURCE.matcher(Objects.requireNonNullElse(item.getMessage(), "").strip())
                        .replaceFirst(""),
                item.getLocation());
    }
}
