package de.rechnum.audit;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CsvTest {

    // The hash tells a missing value from an empty text, so the file must as well (ADR 0028).
    @Test
    void writesAMissingValueAsAnEmptyCellAndAnEmptyTextQuoted() {
        assertThat(Csv.cell(null)).isEmpty();
        assertThat(Csv.cell("")).isEqualTo("\"\"");
    }

    @Test
    void quotesOnlyWhatRfc4180Requires() {
        assertThat(Csv.cell("=1+1")).isEqualTo("=1+1");
        assertThat(Csv.cell("Berg, \"Jonas\"")).isEqualTo("\"Berg, \"\"Jonas\"\"\"");
        assertThat(Csv.cell("two\nlines")).isEqualTo("\"two\nlines\"");
        assertThat(Csv.cell("two\rlines")).isEqualTo("\"two\rlines\"");
    }
}
