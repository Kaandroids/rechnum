package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

// A stored doubt no longer known, such as one since renamed (ADR 0063).
@ExtendWith(OutputCaptureExtension.class)
class DoubtsTest {

    // A person looks at the invoice rather than no one being able to open it; the log tells once, not on every read.
    @Test
    void anUnknownDoubtStopsAndIsLoggedOnce(CapturedOutput output) {
        assertThat(Doubts.stops("RENAMED_SINCE")).isTrue();
        assertThat(Doubts.stopping(List.of("RENAMED_SINCE", "LOW_CONFIDENCE"))).containsExactly("RENAMED_SINCE");

        assertThat(output.getAll().split("RENAMED_SINCE", -1)).hasSize(2);
    }
}
