package de.rechnum.organization;

import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * What a new organization gave when it was set up, beside its name (ADR 0064): its head office, its lines of business
 * and its tax ids. Published in the transaction that creates the organization and its owner, in that organization; the
 * analysis module, which keeps these, writes them as it handles it, by the setting's own rules. A refusal there is
 * thrown and sets up nothing.
 *
 * @param role the owner's role, as the audit log records it
 */
public record OrganizationSetUp(UUID organizationId, UUID ownerId, String role, String name, Given given) {

    /**
     * What the setup gave of these.
     *
     * @param headOffice none for a setup from before the four steps
     * @param linesOfBusiness empty for none given
     * @param mainLineOfBusiness the index of the main one; none for the first
     * @param taxIds none for none given
     */
    public record Given(
            @Nullable HeadOffice headOffice,
            List<LineOfBusiness> linesOfBusiness,
            @Nullable Integer mainLineOfBusiness,
            @Nullable TaxIds taxIds) {}

    /** The head office's address, in Germany as every site for now. */
    public record HeadOffice(String street, String postcode, String city) {}

    /** One line of business: a code of rechnum's list, or own words. */
    public record LineOfBusiness(
            @Nullable String code, @Nullable String own) {}

    /** The tax ids, blank for none, and whether it is a small business (§ 19 UStG); none for not said. */
    public record TaxIds(
            @Nullable String vatId,
            @Nullable String taxNumber,
            @Nullable Boolean smallBusiness) {}
}
