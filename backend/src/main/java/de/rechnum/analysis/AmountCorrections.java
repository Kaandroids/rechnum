package de.rechnum.analysis;

import de.rechnum.invoice.NotAChoiceException;
import de.rechnum.invoice.NotARateException;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * A person's corrections of call B's values (ADR 0045, 0050) and of call C's positions (ADR 0052), as of call A's: each
 * replaces the model's text of its value, counts as certain and is not looked for on the document. What a rule computes
 * and the tax case are not changed: they follow the values they come from, computed again. A choice, such as the
 * payment method, is picked among the schema's options, not typed.
 *
 * <p>A position is corrected part by part, by its place in call C's list, which stays as it is so each correction keeps
 * its line: one a person adds takes the next place, and one they remove has every part not on the document.
 */
final class AmountCorrections {

    /**
     * Rates a person may give, though the reading has fewer: German VAT knows three (0, 7 and 19 %), so an invoice
     * entered by hand, or one call B read one rate of, can hold all of them.
     */
    static final int RATES = 3;

    private static final String PRINTED = "#/$defs/printed";
    private static final String ADVANCES = "amounts.advances";
    private static final String RATES_PATH = "amounts.rates";
    private static final Pattern RATE_FIELD = Pattern.compile("(?:amounts\\.rates|positions)\\[\\d+]\\.rate");
    // As the dialog takes it: up to two digits, a decimal part of up to two, and the percent sign or not.
    private static final Pattern A_RATE = Pattern.compile("\\d{1,2}(?:[.,]\\d{1,2})? ?%?");
    private static final String POSITIONS = "positions";

    private static final String NOT_PRINTED = "NOT_PRINTED";

    // What a choice without an option for nothing printed is when a person says it is not on the document: what call
    // B answers for it then. An invoice says it is paid, or it is open.
    private static final Map<String, String> NOT_GIVEN = Map.of("payment.paid", "OPEN");

    // Each value a person may change, by its path, with a list's entries as {@code []}: null for a printed text, the
    // options for a choice.
    private final Map<String, @Nullable List<String>> fields = new LinkedHashMap<>();
    private final JsonNode schema;
    // The parts of a position call C reads, each a printed text.
    private final List<String> positionParts;

    /**
     * @param schema call B's schema
     * @param positionsSchema call C's schema, whose positions a person may change too
     */
    AmountCorrections(JsonNode schema, JsonNode positionsSchema) {
        this.schema = schema;
        collect(schema, "");
        fields.forEach((path, options) -> notGiven(path));
        positionParts = positionsSchema.at("/properties/positions/items/properties").propertyNames().stream()
                .toList();
    }

    // What a choice is when nothing is given for it: its option for nothing printed, else what call B answers then.
    private String notGiven(String path) {
        var options = fields.get(path);
        if (options != null && options.contains(NOT_PRINTED)) {
            return NOT_PRINTED;
        }
        var given = NOT_GIVEN.get(path);
        if (options != null && given == null) {
            throw new IllegalStateException("No value for " + path + " when nothing is given");
        }
        return given == null ? NOT_PRINTED : given;
    }

    private void collect(JsonNode node, String path) {
        if (PRINTED.equals(node.path("$ref").asString(""))) {
            fields.put(path, null);
            return;
        }
        var properties = node.path("properties");
        if (properties.has("value") && properties.has("evidence")) {
            fields.put(
                    path,
                    properties
                            .at("/value/enum")
                            .valueStream()
                            .map(JsonNode::asString)
                            .toList());
            return;
        }
        if (node.path("type").asString("").equals("array")) {
            collect(node.get("items"), path + "[]");
            return;
        }
        // Neither printed nor a choice of its own, such as what the days of payment count from: it follows the
        // printed days and is not on the screen to change.
        for (var name : properties.propertyNames()) {
            collect(properties.get(name), path.isEmpty() ? name : path + "." + name);
        }
    }

    /**
     * The values of this answer a person may change: each printed one and each choice; a rate up to {@link #RATES},
     * however many the answer has; an advance only as the answer has it, as an invoice entered by hand has none.
     */
    Set<String> changeable(JsonNode answer) {
        var changeable = new LinkedHashSet<String>();
        fields.keySet().forEach(path -> {
            if (path.startsWith(RATES_PATH + "[]")) {
                var count = Math.max(RATES, answer.at("/amounts/rates").size());
                for (var index = 0; index < count; index++) {
                    changeable.add(path.replace("[]", "[" + index + "]"));
                }
            } else if (path.startsWith(ADVANCES + "[]")) {
                for (var index = 0; index < answer.at("/amounts/advances").size(); index++) {
                    changeable.add(path.replace("[]", "[" + index + "]"));
                }
            } else {
                changeable.add(path);
            }
        });
        // Each position read, and as many again as call C reads at most, for those a person adds: the rest of a list
        // cut off at its most too (ADR 0052). None before call C read the document: there is no list to add to.
        if (answer.path(POSITIONS).isArray()) {
            var count = answer.get(POSITIONS).size() + PositionNormalisation.MOST;
            for (var index = 0; index < count; index++) {
                for (var part : positionParts) {
                    changeable.add(POSITIONS + "[" + index + "]." + part);
                }
            }
        }
        return changeable;
    }

    /** An answer that read nothing, for an invoice a person enters by hand (ADR 0049). */
    JsonNode empty() {
        return empty(schema, "");
    }

    private JsonNode empty(JsonNode node, String path) {
        var factory = JsonNodeFactory.instance;
        var type = node.path("type").asString("");
        if (PRINTED.equals(node.path("$ref").asString(""))) {
            return factory.nullNode();
        }
        if (type.equals("array")) {
            return factory.arrayNode();
        }
        if (node.has("enum")) {
            // A choice of the answer's own, such as what days count from: the option for nothing printed.
            return factory.stringNode(NOT_PRINTED);
        }
        if (!type.equals("object")) {
            return factory.nullNode();
        }
        var object = factory.objectNode();
        var properties = node.path("properties");
        if (properties.has("value") && properties.has("evidence")) {
            object.put("value", notGiven(path));
            object.putNull("evidence");
            return object;
        }
        properties
                .propertyNames()
                .forEach(name ->
                        object.set(name, empty(properties.get(name), path.isEmpty() ? name : path + "." + name)));
        return object;
    }

    /**
     * Refuses a VAT rate given as other than a rate in percent, as a person gives it (#526): the invoice's rates and
     * its positions'. Blank is none. Any rate is one, a foreign or a past one too, which the checks mark as
     * information.
     *
     * @throws NotARateException if a rate is given as other than a rate
     */
    void requireRates(Map<String, @Nullable String> corrections) {
        corrections.forEach((path, text) -> {
            if (text != null
                    && RATE_FIELD.matcher(path).matches()
                    && !text.isBlank()
                    && !A_RATE.matcher(Printed.plain(text)).matches()) {
                throw new NotARateException(path);
            }
        });
    }

    /**
     * Refuses a choice given as other than one of its options, as a person gives it. Not where corrections are applied
     * again: one a later version of the schema no longer offers must not stop the document's runs.
     *
     * @throws NotAChoiceException if a choice is given as other than one of its options
     */
    void requireChoices(Map<String, @Nullable String> corrections) {
        corrections.forEach((path, text) -> {
            var options = fields.get(listed(path));
            if (options != null && text != null && !options.contains(text)) {
                throw new NotAChoiceException(path, options);
            }
        });
    }

    /**
     * The answer with each correction of its values applied, and their places marked as typed by a person. A correction
     * of a value this answer does not have is left out, as for call A's, and so is a choice no longer among its
     * options.
     *
     * @param places locate's places of call B's values, by path; changed in place
     */
    JsonNode apply(JsonNode answer, Map<String, @Nullable String> corrections, ObjectNode places) {
        var corrected = (ObjectNode) answer.deepCopy();
        var changeable = changeable(answer);
        var read = answer.path(POSITIONS).size();
        corrections.forEach((path, text) -> {
            var options = fields.get(listed(path));
            if (!changeable.contains(path) || (options != null && text != null && !options.contains(text))) {
                return;
            }
            var at = slot(corrected, path);
            if (options != null) {
                // The person's pick is its own evidence: what they gave, as for a typed value.
                var choice = at.parent().putObject(at.name());
                // Picked as not printed: as nothing given, with no evidence, not as a printed text of that name.
                var none = text == null || text.equals(NOT_PRINTED);
                choice.put("value", none ? notGiven(listed(path)) : text);
                if (none) {
                    choice.putNull("evidence");
                } else {
                    choice.putObject("evidence").put("text", text).put("confidence", 100);
                }
            } else if (text == null) {
                at.parent().putNull(at.name());
            } else {
                at.parent().putObject(at.name()).put("text", text).put("confidence", 100);
            }
            places.putObject(path).put("status", ReadingCorrections.BY_A_PERSON);
        });
        // A position a person adds, where call C's answer was cut off or counted more: the list is theirs now, all of
        // the document's, and its sum is checked against the invoice's amounts again.
        if (corrected.path(POSITIONS).size() > read) {
            corrected.put("cutOff", false);
            corrected.put("count", corrected.get(POSITIONS).size());
        }
        return corrected;
    }

    // A position with nothing on the document, such as one a person adds before its parts are given.
    private ObjectNode emptyPosition() {
        var position = JsonNodeFactory.instance.objectNode();
        positionParts.forEach(position::putNull);
        return position;
    }

    /** Whether a field is a choice, given as one of its options rather than typed. */
    boolean isChoice(String path) {
        return fields.get(listed(path)) != null;
    }

    // A path as the schema names it: a list's entries as {@code []}.
    private static String listed(String path) {
        return path.replaceAll("\\[\\d+]", "[]");
    }

    private record Slot(ObjectNode parent, String name) {}

    // Where a path's value goes; a rate beyond the answer's added, with nothing printed in it.
    private Slot slot(ObjectNode root, String path) {
        var parts = path.split("\\.");
        ObjectNode node = root;
        for (var index = 0; index < parts.length - 1; index++) {
            var part = parts[index];
            var list = part.indexOf('[');
            if (list < 0) {
                node = (ObjectNode) node.get(part);
                continue;
            }
            var name = part.substring(0, list);
            var position = Integer.parseInt(part.substring(list + 1, part.length() - 1));
            var entries = (ArrayNode) node.get(name);
            while (entries.size() <= position) {
                entries.add(
                        name.equals(POSITIONS)
                                ? emptyPosition()
                                : empty(
                                        schema.at("/properties/amounts/properties/" + name + "/items"),
                                        "amounts." + name + "[]"));
            }
            node = (ObjectNode) entries.get(position);
        }
        return new Slot(node, parts[parts.length - 1]);
    }
}
