package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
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

    // What a part of a file is called is written by the file's author: a page's content that calls itself a picture
    // is still unpacked when the page is read.
    @Test
    void contentThatCallsItselfAPictureIsMeasuredAllTheSame() {
        var file = TestPdfs.unpackingToWhileLabelledAsPicture(FileInspection.MAX_UNPACKED_BYTES + 1024 * 1024);

        assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE);
    }

    @Test
    void contentPackedBehindAFilterThatChangesNothingIsMeasuredAllTheSame() {
        var file = TestPdfs.unpackingBehindAnotherFilterTo(FileInspection.MAX_UNPACKED_BYTES + 1024 * 1024);

        assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE);
    }

    // The filters for pictures cannot be measured into nothing, and no program packs a page's text with them.
    @Test
    void contentPackedTheWayOnlyPicturesAreCannotBeAnalysed() {
        assertRefused(() -> FileInspection.inspect(TestPdfs.withContentPackedAsAPicture()), Reason.BROKEN);
    }

    // The reader unpacks a part each time a page names it.
    @Test
    void contentNamedManyTimesCountsEachTime() {
        var megabyte = 1024 * 1024;
        var times = (int) (FileInspection.MAX_UNPACKED_BYTES / megabyte) + 1;

        assertThat(FileInspection.inspect(TestPdfs.namingTheSameContent(times - 2, megabyte))
                        .pages())
                .isOne();
        assertRefused(() -> FileInspection.inspect(TestPdfs.namingTheSameContent(times, megabyte)), Reason.TOO_LARGE);
    }

    @Test
    void aFileWhoseDrawingNeverEndsIsGivenUpSoon() {
        var file = TestPdfs.drawingWithoutEnd();

        assertThat(file.length).isLessThan(16 * 1024);
        assertTimeoutPreemptively(
                Duration.ofSeconds(30), () -> assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE));
    }

    @Test
    void aFileThatTakesLongerThanAllowedIsGivenUp() {
        var file = TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711"));

        assertRefused(() -> FileInspection.inspect(file, Duration.ofSeconds(-1)), Reason.TOO_LARGE);
    }

    // Empty pages have no instruction to count, and a file can hold very many of them.
    @Test
    void emptyPagesCountAgainstTheTimeAllowedToo() {
        assertRefused(() -> FileInspection.inspect(TestPdfs.withPages(3), Duration.ofSeconds(-1)), Reason.TOO_LARGE);
    }

    @Test
    void aPageOfBlanksCarriesNoText() {
        assertThat(FileInspection.inspect(TestPdfs.withPages(List.of("   ", "x"))))
                .isEqualTo(new FileInspection.Inspection(2, List.of(2), false));
    }

    // The number of pages a file states is whatever its author wrote.
    @Test
    void countsThePagesThereAreNotTheNumberTheFileStates() {
        assertThat(FileInspection.inspect(TestPdfs.withPagesButStating(3, 1)))
                .isEqualTo(new FileInspection.Inspection(3, List.of(1, 2, 3), false));
        assertThat(FileInspection.inspect(TestPdfs.withPagesButStating(2, -5)).pages())
                .isEqualTo(2);
        assertRefused(
                () -> FileInspection.inspect(TestPdfs.withPagesButStating(FileInspection.MAX_PAGES + 1, 1)),
                Reason.TOO_MANY_PAGES);
    }

    // Such a file fails in the reader as a damaged one does; the user is told what it is.
    @Test
    void aFileEncryptedInAWayTheReaderDoesNotKnowCountsAsEncrypted() {
        assertRefused(() -> FileInspection.inspect(TestPdfs.lockedInAWayTheReaderDoesNotKnow()), Reason.ENCRYPTED);
    }

    // To tell a damaged file from a fault of the reader afterwards.
    @Test
    void whatTheReaderSaidAboutABrokenFileIsKept() {
        var whole = TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711"));

        assertThatThrownBy(() -> FileInspection.inspect(Arrays.copyOf(whole, whole.length / 3)))
                .isInstanceOf(CannotBeAnalysed.class)
                .hasCauseInstanceOf(java.io.IOException.class);
    }

    // One instruction can show any number of characters: blanks without end are no way around the limit.
    @Test
    void aPageOfBlanksWithoutEndIsGivenUp() {
        var file = TestPdfs.withPages(List.of(" ".repeat((int) FileInspection.MAX_INSTRUCTIONS + 1)));

        assertRefused(() -> FileInspection.inspect(file), Reason.TOO_LARGE);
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

    // A logo with see-through parts comes as two pictures, the second hanging on the first. Neither is unpacked here.
    @Test
    void aSeeThroughPictureIsAPictureToo() {
        var side = 4800;
        assertThat(4L * side * side).isGreaterThan(FileInspection.MAX_UNPACKED_BYTES);

        assertThat(FileInspection.inspect(TestPdfs.withSeeThroughPicture(side, false)))
                .isEqualTo(new FileInspection.Inspection(1, List.of(), false));
        assertThat(FileInspection.inspect(TestPdfs.withSeeThroughPicture(64, true)))
                .isEqualTo(new FileInspection.Inspection(1, List.of(), false));
    }

    private static void assertRefused(ThrowingCallable inspection, Reason reason) {
        assertThatThrownBy(inspection)
                .isInstanceOfSatisfying(
                        CannotBeAnalysed.class,
                        refusal -> assertThat(refusal.reason()).isEqualTo(reason));
    }
}
