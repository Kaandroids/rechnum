package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.invoice.NotAChoiceException;
import de.rechnum.invoice.NotARateException;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AmountCorrectionsTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final AmountCorrections corrections = new AmountCorrections(
            Prompt.load(AmountReading.PROMPT, AmountReading.VERSION, json).schema(),
            Prompt.load(PositionReading.PROMPT, PositionReading.VERSION, json).schema());

    // A correction a later version of the schema no longer offers, applied again when the document is analysed again:
    // left out, as a field call A no longer reads, so the run still ends.
    @Test
    void aChoiceNoLongerOfferedIsLeftOutWhenAppliedAgain() {
        var places = json.createObjectNode();

        var corrected = corrections.apply(corrections.empty(), Map.of("payment.method", "CHEQUE"), places);

        assertThat(corrected.at("/payment/method/value").asString()).isEqualTo("NOT_PRINTED");
        assertThat(places.isEmpty()).isTrue();
        // As a person gives it, it is refused.
        assertThatThrownBy(() -> corrections.requireChoices(Map.of("payment.method", "CHEQUE")))
                .isInstanceOf(NotAChoiceException.class);
    }

    // A VAT rate is a number in percent as a person gives it (#526): any rate, a foreign or past one too, as the checks
    // mark it as information; blank is none. Anything else is refused, the invoice's rates and the positions' alike.
    @Test
    void aRateIsARateInPercent() {
        for (var rate : new String[] {"19", "19 %", "7%", "0", "17", "5,5 %", "16.00", " ", ""}) {
            corrections.requireRates(Map.of("amounts.rates[0].rate", rate, "positions[2].rate", rate));
        }
        for (var rate : new String[] {"neunzehn", "19,5,0", "190", "19 % netto", "-7"}) {
            assertThatThrownBy(() -> corrections.requireRates(Map.of("amounts.rates[1].rate", rate)))
                    .as(rate)
                    .isInstanceOf(NotARateException.class);
            assertThatThrownBy(() -> corrections.requireRates(Map.of("positions[0].rate", rate)))
                    .as(rate)
                    .isInstanceOf(NotARateException.class);
        }
        // Only rates: an amount is judged by its own rules.
        corrections.requireRates(Map.of("amounts.rates[0].net", "neunzehn"));
    }

    // A position is corrected part by part where it stands; one a person adds takes the next place, with nothing on the
    // document in the parts they leave out, and the list is no longer cut off (ADR 0052).
    @Test
    void aPositionIsChangedWhereItStandsAndOneAddedTakesTheNextPlace() {
        var answer = json.readTree("""
                {"positions": [{"description": {"text": "Papier", "confidence": 90}, "quantity": null, "unit": null,
                  "unitPrice": null, "discount": null, "amount": {"text": "10,00", "confidence": 90}, "rate": null}],
                 "cutOff": true}""");
        var places = json.createObjectNode();

        var corrected = corrections.apply(
                answer,
                Map.of("positions[0].description", "Druckerpapier", "positions[1].description", "Toner"),
                places);

        assertThat(corrected.at("/positions/0/description/text").asString()).isEqualTo("Druckerpapier");
        assertThat(corrected.at("/positions/0/amount/text").asString()).isEqualTo("10,00");
        assertThat(corrected.at("/positions/1/description/text").asString()).isEqualTo("Toner");
        assertThat(corrected.at("/positions/1/amount").isNull()).isTrue();
        assertThat(corrected.get("cutOff").asBoolean()).isFalse();
        assertThat(corrected.get("count").asInt()).isEqualTo(2);
        assertThat(places.at("/positions[1].description/status").asString()).isEqualTo(ReadingCorrections.BY_A_PERSON);
        // Changed only: still cut off.
        assertThat(corrections
                        .apply(answer, Map.of("positions[0].unit", "Pak."), json.createObjectNode())
                        .get("cutOff")
                        .asBoolean())
                .isTrue();
    }

    // Up to as many as call C reads at most; none before it read the document.
    @Test
    void positionsAreChangeableOnceCallCReadTheDocument() {
        var withPositions = json.readTree("{\"positions\": []}");

        assertThat(corrections.changeable(withPositions))
                .contains("positions[0].description", "positions[119].rate")
                .doesNotContain("positions[120].description", "amountsAre", "count");
        // Cut off at its most: as many again, for the rest a person adds.
        var cutOff = json.createObjectNode();
        var read = cutOff.putArray("positions");
        for (var index = 0; index < PositionNormalisation.MOST; index++) {
            read.addObject();
        }
        assertThat(corrections.changeable(cutOff))
                .contains("positions[239].description")
                .doesNotContain("positions[240].description");
        assertThat(corrections.changeable(json.readTree("{}"))).noneMatch(field -> field.startsWith("positions"));
    }
}
