package de.rechnum.analysis;

import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * Call B's values by their paths, as every step after it names them: {@code amounts.gross},
 * {@code amounts.rates[0].tax}, {@code payment.method}. A choice, such as the payment method, by the evidence it rests
 * on.
 */
final class CallBValues {

    private static final String EVIDENCE = ".evidence";

    private CallBValues() {}

    /**
     * Every value call B's answer prints, by its path; a list's entries by their index. A value without text is not
     * printed, as the normalisation takes it.
     */
    static Map<String, JsonNode> printed(JsonNode answer) {
        var printed = new LinkedHashMap<String, JsonNode>();
        collect(answer, "", printed);
        return printed;
    }

    private static void collect(JsonNode node, String path, Map<String, JsonNode> printed) {
        if (node.isObject() && node.has("text") && node.has("confidence")) {
            if (node.get("text").isString()
                    && !Printed.plain(node.get("text").asString()).isEmpty()) {
                printed.put(
                        path.endsWith(EVIDENCE) ? path.substring(0, path.length() - EVIDENCE.length()) : path, node);
            }
            return;
        }
        if (node.isObject()) {
            for (var name : node.propertyNames()) {
                collect(node.get(name), path.isEmpty() ? name : path + "." + name, printed);
            }
        } else if (node.isArray()) {
            for (var index = 0; index < node.size(); index++) {
                collect(node.get(index), path + "[" + index + "]", printed);
            }
        }
    }

    /** The node a path names in a tree of call B's values, as {@code amounts.rates[0].tax}; missing if none. */
    static JsonNode at(JsonNode root, String path) {
        return root.at("/" + path.replace(".", "/").replaceAll("\\[(\\d+)]", "/$1"));
    }
}
