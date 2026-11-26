package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.DocumentFiles;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Finds each value call A reported on the document (ADR 0039): the page and the box it stands in. That is the evidence
 * that the value is printed at all, where the model could have made it up, and the place a person is shown when they
 * point at the value.
 *
 * <p>A page that is a picture, such as a scan, has no text to find anything in; its values stay without a place until
 * such pages are read (#353).
 */
@Component
class ValuePlaces implements AnalysisStep {

    private final DocumentFiles files;

    ValuePlaces(DocumentFiles files) {
        this.files = files;
    }

    @Override
    public String id() {
        return "locate";
    }

    /** Where call B's values stand, by their paths (CallBValues). */
    static final String CALL_B = "callB";

    // 2: call B's values too (ADR 0050).
    @Override
    public int version() {
        // 3: call C's positions are looked for too (ADR 0052).
        return 3;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Finds each printed value on its page: the evidence that it is printed, and where to highlight it.",
                List.of("read", "amounts", "positions"),
                List.of(
                        "for each value: the page and the box it stands in, as fractions of the page",
                        "or that it was not found on the document",
                        "or that its page is a picture without text"));
    }

    @Override
    public Object run(StepContext context) {
        // Cloud Storage not answering may pass: an ordinary failure, tried again.
        var file = files.read(context.organizationId(), context.documentId());
        return locate(
                context.output("read"),
                PositionNormalisation.withPositions(context.output("amounts"), context.output("positions")),
                PageText.of(file, FileInspection.MAX_TIME));
    }

    /** @throws Normalisation.NotAsCallAGivesIt if the answer is not built as call A's schema says */
    static Map<String, Object> locate(JsonNode read, JsonNode amounts, List<PageText> pages) {
        Normalisation.requireShape(read);
        var places = new LinkedHashMap<String, Object>();
        var title = new LinkedHashMap<String, @Nullable Place>();
        title.put("title", place(read.at("/document/title"), pages));
        places.put("document", title);
        for (var group : List.of("identity", "sender", "recipient")) {
            var fields = new LinkedHashMap<String, @Nullable Place>();
            for (var field : read.get(group).propertyNames()) {
                fields.put(field, place(read.get(group).get(field), pages));
            }
            places.put(group, fields);
        }
        var callB = new LinkedHashMap<String, @Nullable Place>();
        CallBValues.printed(amounts).forEach((path, value) -> callB.put(path, place(value, pages)));
        places.put(CALL_B, callB);
        return places;
    }

    /**
     * @param status whether the value was found
     * @param page the page it was found on, from 1; null unless found
     * @param x the box's left edge as a fraction of the page's width, from the left; null unless found, as the others
     * @param y its top edge as a fraction of the page's height, from the top
     */
    record Place(
            Status status,
            @Nullable Integer page,
            @Nullable Double x,
            @Nullable Double y,
            @Nullable Double width,
            @Nullable Double height) {

        static Place none(Status status) {
            return new Place(status, null, null, null, null, null);
        }
    }

    enum Status {
        FOUND,
        /** Every page carries text, and none holds it: the model misread it, or made it up. */
        NOT_FOUND,
        /** Not on the pages that carry text, and a page is a picture, where it may stand. */
        NO_TEXT
    }

    /** Null for a value that is not printed. */
    private static @Nullable Place place(JsonNode value, List<PageText> pages) {
        // As the normalisation takes it: a value without text is not printed.
        if (value.isMissingNode()
                || value.isNull()
                || !value.path("text").isString()
                || Printed.plain(value.get("text").asString()).isEmpty()) {
            return null;
        }
        var text = value.get("text").asString();
        var label = value.path("label").isString() ? value.get("label").asString() : null;
        var named = value.path("page").asInt(0);
        // The page the model named first: the same text may stand on another page too.
        var order = new ArrayList<Integer>();
        if (named >= 1 && named <= pages.size()) {
            order.add(named);
        }
        for (var page = 1; page <= pages.size(); page++) {
            if (page != named) {
                order.add(page);
            }
        }
        for (var page : order) {
            var box = PrintedPlaces.find(pages.get(page - 1), text, label);
            if (box.isPresent()) {
                return new Place(
                        Status.FOUND,
                        page,
                        rounded(box.get().x()),
                        rounded(box.get().y()),
                        rounded(box.get().width()),
                        rounded(box.get().height()));
            }
        }
        // The model's page may be off: a value that is on none of the pages with text may stand on a picture.
        return Place.none(pages.stream().anyMatch(PageText::isPicture) ? Status.NO_TEXT : Status.NOT_FOUND);
    }

    // Four places are less than a pixel on any screen, and keep the output short.
    private static double rounded(double fraction) {
        return Math.round(fraction * 10_000) / 10_000.0;
    }
}
