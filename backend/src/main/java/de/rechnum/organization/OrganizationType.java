package de.rechnum.organization;

/**
 * What an organization is (ADR 0021), chosen when it is set up and never changed. Advisor and bookkeeping firms come
 * with mandates (ADR 0004, implementation order step 4): only a company can be set up for now.
 */
enum OrganizationType {
    COMPANY,
    ADVISOR_FIRM,
    BOOKKEEPING_FIRM
}
