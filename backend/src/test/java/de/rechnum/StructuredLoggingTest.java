package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ExtendWith(OutputCaptureExtension.class)
class StructuredLoggingTest {

    @Test
    void logsJsonLinesThatCloudLoggingUnderstands(CapturedOutput output) {
        LoggerFactory.getLogger(StructuredLoggingTest.class).warn("structured logging probe");

        assertThat(output.getOut().lines().filter(line -> line.contains("structured logging probe")))
                .singleElement()
                .asString()
                .startsWith("{")
                .contains("\"severity\":\"WARNING\"", "\"time\":")
                .doesNotContain("\"level\":", "\"@timestamp\":");
    }
}
