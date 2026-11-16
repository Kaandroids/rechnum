package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class DocumentIntakeTest {

    @Test
    void keepsTheNameAsPeopleKnowTheFile() {
        assertThat(DocumentIntake.fileName("Rechnung_Bürobedarf_Kaiser_Nov.pdf"))
                .isEqualTo("Rechnung_Bürobedarf_Kaiser_Nov.pdf");
    }

    @Test
    void dropsAPathSomeBrowsersSendAlong() {
        assertThat(DocumentIntake.fileName("C:\\Users\\anna\\Desktop\\RE-4711.pdf"))
                .isEqualTo("RE-4711.pdf");
        assertThat(DocumentIntake.fileName("../../etc/RE-4711.pdf")).isEqualTo("RE-4711.pdf");
    }

    @Test
    void dropsCharactersThatWouldShowTheNameAsAnother() {
        // A right-to-left override would show this as "Rechnung_2026tab.pdf".
        assertThat(DocumentIntake.fileName("Rechnung_2026\u202Efdp.bat")).isEqualTo("Rechnung_2026fdp.bat");
        assertThat(DocumentIntake.fileName("RE\u200B-4711\u2066.pdf")).isEqualTo("RE-4711.pdf");
    }

    @Test
    void dropsControlCharactersAndSurroundingSpace() {
        assertThat(DocumentIntake.fileName("  RE-\u00004711\n.pdf ")).isEqualTo("RE-4711.pdf");
    }

    @Test
    void cutsANameTooLongToStoreAtCharactersNotBytes() {
        var name = DocumentIntake.fileName("€".repeat(300) + ".pdf");

        assertThat(name).hasSize(255).matches("€+");
    }

    @Test
    void namesAFileThatCameWithoutOne() {
        assertThat(DocumentIntake.fileName(null)).isEqualTo("document.pdf");
        assertThat(DocumentIntake.fileName(" \t")).isEqualTo("document.pdf");
        assertThat(DocumentIntake.fileName("C:\\Users\\anna\\")).isEqualTo("document.pdf");
    }
}
