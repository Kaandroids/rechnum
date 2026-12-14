package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.TestcontainersConfiguration;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;

/** With the application's logging set up: what Mustang and its rule engine would log stays out of the logs (GDPR). */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ExtendWith(OutputCaptureExtension.class)
class EInvoiceValidationLoggingTest {

    @Test
    void validatingAnEInvoiceLogsNothingOfIt(CapturedOutput output) throws IOException {
        String xml;
        try (var in = getClass().getResourceAsStream("/analysis/einvoice/xrechnung-cii.xml")) {
            xml = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }

        var result = EInvoiceValidation.validate(
                xml.replaceFirst("<ram:GrandTotalAmount>([0-9]+)\\.", "<ram:GrandTotalAmount>1$1."));

        assertThat(result.valid()).isFalse();
        assertThat(output.getAll()).doesNotContain("BR-CO-15", "FailedAssert", "mustangproject", "schematron");
    }
}
