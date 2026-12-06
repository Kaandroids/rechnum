package de.rechnum.analysis;

import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * What in a model's answer its schema does not allow: for the part of JSON Schema the schemas of the analysis use. The
 * recorded answers are checked with it, so the stand-in model gives only what the real one could.
 */
final class SchemaViolations {

    private final JsonNode root;

    private SchemaViolations(JsonNode root) {
        this.root = root;
    }

    /** What in the answer the schema does not allow, each with its path from {@code $}. */
    static List<String> of(JsonNode answer, JsonNode schema) {
        return new SchemaViolations(schema).violations(answer, schema, "$");
    }

    private List<String> violations(JsonNode value, JsonNode schema, String path) {
        var found = new ArrayList<String>();
        if (schema.has("$ref")) {
            schema = root.at(schema.get("$ref").asString().substring(1));
        }
        if (schema.has("anyOf")) {
            for (var choice : schema.get("anyOf")) {
                if (violations(value, choice, path).isEmpty()) {
                    return found;
                }
            }
            found.add(path + " fits none of the schema's choices");
            return found;
        }
        var types = new ArrayList<String>();
        if (schema.get("type").isArray()) {
            schema.get("type").forEach(type -> types.add(type.asString()));
        } else {
            types.add(schema.get("type").asString());
        }
        if (value.isNull()) {
            if (!types.contains("null")) {
                found.add(path + " is no " + types.getFirst());
            }
            return found;
        }
        var type = types.stream()
                .filter(candidate -> !candidate.equals("null"))
                .findFirst()
                .orElse(null);
        if (type == null) {
            found.add(path + " is no null");
            return found;
        }
        var fits = switch (type) {
            case "object" -> value.isObject();
            case "string" -> value.isString();
            case "integer" -> value.isIntegralNumber();
            case "boolean" -> value.isBoolean();
            case "array" -> value.isArray();
            default -> throw new IllegalStateException("A type the check does not know: " + type);
        };
        if (!fits) {
            found.add(path + " is no " + type);
            return found;
        }
        if (schema.has("enum") && schema.get("enum").valueStream().noneMatch(value::equals)) {
            found.add(path + " is not one of the schema's values");
        }
        if (schema.has("minimum") && value.asInt() < schema.get("minimum").asInt()) {
            found.add(path + " is below " + schema.get("minimum").asInt());
        }
        if (schema.has("maximum") && value.asInt() > schema.get("maximum").asInt()) {
            found.add(path + " is above " + schema.get("maximum").asInt());
        }
        if (type.equals("array")) {
            for (var index = 0; index < value.size(); index++) {
                found.addAll(violations(value.get(index), schema.get("items"), path + "[" + index + "]"));
            }
        }
        if (type.equals("object")) {
            for (var required : schema.get("required")) {
                if (!value.has(required.asString())) {
                    found.add(path + " lacks " + required.asString());
                }
            }
            for (var name : value.propertyNames()) {
                var property = schema.get("properties").get(name);
                if (property == null) {
                    found.add(path + " has " + name + ", which the schema does not know");
                } else {
                    found.addAll(violations(value.get(name), property, path + "." + name));
                }
            }
        }
        return found;
    }
}
