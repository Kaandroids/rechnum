package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.invoice.NotAChoiceException;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AmountCorrectionsTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final AmountCorrections corrections = new AmountCorrections(
            Prompt.load(AmountReading.PROMPT, AmountReading.VERSION, json).schema());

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
}
