package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;

class FileInspectionTest {

    @Test
    void countsThePagesAndNamesThoseThatCarryText() {
        var file = TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711", "", "Seite 3 von 3"));

        assertThat(FileInspection.inspect(file)).isEqualTo(new FileInspection.Inspection(3, List.of(1, 3), false));
    }

    // A scan: pictures of pages. It opens and is counted; reading its text is a step of its own (#353).
    @Test
    void aFileOfPicturesOnlyHasNoPageWithText() {
        assertThat(FileInspection.inspect(TestPdfs.withPages(List.of("", ""))))
                .isEqualTo(new FileInspection.Inspection(2, List.of(), false));
    }

    // No password is ever asked for or stored (ADR 0040).
    @Test
    void aFileThatAsksForAPasswordCannotBeAnalysed() {
        assertRefused(() -> FileInspection.inspect(TestPdfs.lockedWithPassword()), Reason.ENCRYPTED);
    }

    // Many invoices are protected against changes only: they open for everyone, in the document window too.
    @Test
    void aFileProtectedOnlyAgainstChangesIsRead() {
        assertThat(FileInspection.inspect(TestPdfs.protectedAgainstChanges()))
                .isEqualTo(new FileInspection.Inspection(1, List.of(1), true));
    }

    @Test
    void aFileCutOffOrNotAPdfCannotBeAnalysed() {
        var whole = TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711"));

        assertRefused(() -> FileInspection.inspect(Arrays.copyOf(whole, whole.length / 3)), Reason.BROKEN);
        assertRefused(
                () -> FileInspection.inspect("%PDF-1.7 not a document".getBytes(StandardCharsets.US_ASCII)),
                Reason.BROKEN);
    }

    @Test
    void readsAFileUpToThePageLimitAndNoFurther() {
        assertThat(FileInspection.inspect(TestPdfs.withPages(FileInspection.MAX_PAGES))
                        .pages())
                .isEqualTo(FileInspection.MAX_PAGES);
        assertRefused(
                () -> FileInspection.inspect(TestPdfs.withPages(FileInspection.MAX_PAGES + 1)), Reason.TOO_MANY_PAGES);
    }

    // A small file made to exhaust whoever unpacks it.
    @Test
    void aFileThatUnpacksToMoreThanTheLimitCannotBeAnalysed() {
        var file = TestPdfs.unpackingTo(FileInspection.MAX_UNPACKED_BYTES + 1024 * 1024);

        assertThat(file.length).isLessThan(1024 * 1024);
        assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE);
    }

    @Test
    void aFilePackedTwiceIsMeasuredByWhatItUnpacksToInTheEnd() {
        var file = TestPdfs.unpackingTwiceTo(FileInspection.MAX_UNPACKED_BYTES + 1024 * 1024);

        assertThat(file.length).isLessThan(64 * 1024);
        assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE);
    }

    @Test
    void aFilePackedTwiceBelowTheLimitIsRead() {
        assertThat(FileInspection.inspect(TestPdfs.unpackingTwiceTo(4 * 1024 * 1024)))
                .isEqualTo(new FileInspection.Inspection(1, List.of(), false));
    }

    // A scanned page is a picture of tens of megabytes once unpacked. Pictures are never unpacked here, so they do
    // not count: a scan must not be refused for being a scan.
    @Test
    void aLargePictureDoesNotCountAgainstTheLimit() {
        var side = 4800;
        assertThat(3L * side * side).isGreaterThan(FileInspection.MAX_UNPACKED_BYTES);

        assertThat(FileInspection.inspect(TestPdfs.withPicture(side)))
                .isEqualTo(new FileInspection.Inspection(1, List.of(), false));
    }

    private static void assertRefused(ThrowingCallable inspection, Reason reason) {
        assertThatThrownBy(inspection)
                .isInstanceOfSatisfying(
                        CannotBeAnalysed.class,
                        refusal -> assertThat(refusal.reason()).isEqualTo(reason));
    }
}
