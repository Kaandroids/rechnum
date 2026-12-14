package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import de.rechnum.analysis.EInvoiceValidation.Finding;
import de.rechnum.analysis.EInvoiceValidation.Level;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

/**
 * The samples are the KoSIT's XRechnung test suite's case 01.01a in both syntaxes (Apache License 2.0); the broken ones
 * are made from them here, so each test shows what it broke.
 */
class EInvoiceValidationTest {

    private static final String UBL = sample("xrechnung-ubl.xml");
    private static final String CII = sample("xrechnung-cii.xml");
    private static final String XRECHNUNG = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0";

    @Test
    void anXRechnungInEitherSyntaxIsValid() {
        var ubl = EInvoiceValidation.validate(UBL);
        var cii = EInvoiceValidation.validate(CII);

        assertThat(ubl.valid()).isTrue();
        assertThat(ubl.profile()).isEqualTo(XRECHNUNG);
        assertThat(ubl.findings()).noneMatch(finding -> finding.level() == Level.ERROR);
        assertThat(cii.valid()).isTrue();
        assertThat(cii.profile()).isEqualTo(XRECHNUNG);
    }

    @Test
    void theRulesOfXRechnungAreCheckedInEitherSyntax() {
        // BR-DE-15 is a rule of XRechnung, not of EN 16931: the buyer reference (BT-10) must be there.
        var ubl =
                EInvoiceValidation.validate(UBL.replaceFirst("\\s*<cbc:BuyerReference>[^<]*</cbc:BuyerReference>", ""));
        var cii =
                EInvoiceValidation.validate(CII.replaceFirst("\\s*<ram:BuyerReference>[^<]*</ram:BuyerReference>", ""));

        assertThat(ubl.valid()).isFalse();
        assertThat(ubl.findings()).extracting(Finding::level, Finding::rule).contains(tuple(Level.ERROR, "BR-DE-15"));
        assertThat(cii.valid()).isFalse();
        assertThat(cii.findings()).extracting(Finding::level, Finding::rule).contains(tuple(Level.ERROR, "BR-DE-15"));
    }

    @Test
    void aTotalThatDoesNotAddUpIsAnErrorWithWhereItIs() {
        var result = EInvoiceValidation.validate(
                CII.replaceFirst("<ram:GrandTotalAmount>([0-9]+)\\.", "<ram:GrandTotalAmount>1$1."));

        assertThat(result.valid()).isFalse();
        var total = result.findings().stream()
                .filter(finding -> "BR-CO-15".equals(finding.rule()))
                .findFirst()
                .orElseThrow();
        assertThat(total.level()).isEqualTo(Level.ERROR);
        assertThat(total.message()).contains("BT-112").doesNotContain("[ID ", "/xslt/");
        assertThat(total.location()).contains("CrossIndustryInvoice");
    }

    @Test
    void aWarningLeavesTheFileValid() {
        // Declared as plain EN 16931, the sample meets a rule set that warns of its empty elements, and no more.
        var result = EInvoiceValidation.validate(CII.replace(XRECHNUNG, "urn:cen.eu:en16931:2017"));

        assertThat(result.valid()).isTrue();
        assertThat(result.profile()).isEqualTo("urn:cen.eu:en16931:2017");
        assertThat(result.findings()).isNotEmpty().allMatch(finding -> finding.level() == Level.WARNING);
    }

    @Test
    void aBrokenSchemaIsAnErrorOfNoRule() {
        // MINIMUM allows far less than the sample holds, so its schema refuses it.
        var result = EInvoiceValidation.validate(CII.replace(XRECHNUNG, "urn:factur-x.eu:1p0:minimum"));

        assertThat(result.valid()).isFalse();
        assertThat(result.profile()).isEqualTo("urn:factur-x.eu:1p0:minimum");
        assertThat(result.findings()).anyMatch(finding -> finding.level() == Level.ERROR && finding.rule() == null);
    }

    @Test
    void xmlThatIsNoInvoiceIsInvalid() {
        var result = EInvoiceValidation.validate(
                "<?xml version=\"1.0\"?><Order xmlns=\"urn:example:order\"><ID>4471</ID></Order>");

        assertThat(result.valid()).isFalse();
        assertThat(result.findings()).anyMatch(finding -> finding.level() == Level.ERROR);
    }

    @Test
    void xmlMustangCannotCheckFailsInsteadOfBeingCalledInvalid() {
        // The hardened parser lets no such XML through (#572); should Mustang fail all the same, the invoice is not to
        // blame for it.
        assertThatThrownBy(() -> EInvoiceValidation.validate("<a><b></a>"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("Mustang could not check the XML");
    }

    private static String sample(String name) {
        try (var in = EInvoiceValidationTest.class.getResourceAsStream("/analysis/einvoice/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
