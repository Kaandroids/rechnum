import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LinesOfBusiness, OrganizationTaxIds, Permission, Site, Thresholds } from '../api';
import { authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization } from '../organization/testing';
import { Settings } from './settings';

export const THRESHOLDS = '/api/organizations/current/settings/thresholds';
export const TAX_IDS = '/api/organizations/current/settings/tax-ids';
export const SITES = '/api/organizations/current/settings/sites';
export const LINES = '/api/organizations/current/settings/lines-of-business';
export const OWNER: Permission[] = [...ACCOUNTANT, 'UPDATE_ORGANIZATION'];

export function thresholds(details: Partial<Thresholds> = {}): Thresholds {
  return {
    average: 90,
    minimum: 75,
    defaultAverage: 85,
    defaultMinimum: 70,
    changedBy: { firstName: 'Anna', lastName: 'Neumann', email: null },
    changedAt: '2026-11-20T10:00:00Z',
    ...details,
  };
}

export function site(details: Partial<Site> = {}): Site {
  return {
    id: 'site-1',
    name: 'Muster GmbH',
    street: 'Musterstraße 1',
    postcode: '10115',
    city: 'Berlin',
    country: 'DE',
    headOffice: true,
    ...details,
  };
}

export const HAMBURG = site({
  id: 'site-2',
  name: 'Lager Hamburg',
  street: 'Hafenweg 12',
  postcode: '20457',
  city: 'Hamburg',
  headOffice: false,
});

/** A filled organization's: two from the list and one in its own words, the first the main. */
export const WHOLESALE_AND_OWN: LinesOfBusiness = {
  lines: [{ code: 'WHOLESALE' }, { code: 'ONLINE_RETAIL' }, { own: 'Fahrradwerkstatt' }],
  main: 0,
};

/** The settings page of a member with these rights, nothing answered yet. */
export async function renderSettings(permissions: Permission[] = OWNER, name = 'Muster GmbH') {
  TestBed.configureTestingModule({ providers: authPageProviders });
  await signIn('user-1');
  const http = TestBed.inject(HttpTestingController);
  const selected = TestBed.inject(Organizations).selectAny();
  http.expectOne('/api/organizations').flush([{ ...organization('org-1', name), permissions }]);
  await Promise.resolve();
  answerSelection('org-1');
  await selected;
  const fixture = TestBed.createComponent(Settings);
  fixture.detectChanges();
  return { fixture, http };
}

/** Answers the page's loads, each as given or as a filled organization has it. */
export async function answerLoad(
  fixture: ComponentFixture<unknown>,
  http: HttpTestingController,
  answers: {
    thresholds?: Thresholds;
    taxIds?: OrganizationTaxIds;
    linesOfBusiness?: LinesOfBusiness;
    sites?: Site[];
  } = {},
) {
  http.expectOne(THRESHOLDS).flush(answers.thresholds ?? thresholds());
  http
    .expectOne(TAX_IDS)
    .flush(
      answers.taxIds ?? { vatId: 'DE123456788', taxNumber: '37/123/45678', smallBusiness: false },
    );
  http.expectOne(LINES).flush(answers.linesOfBusiness ?? WHOLESALE_AND_OWN);
  http.expectOne(SITES).flush(answers.sites ?? [site(), HAMBURG]);
  await settle(fixture);
}

export function field(fixture: ComponentFixture<unknown>, name: string): HTMLInputElement {
  return (fixture.nativeElement as HTMLElement).querySelector(`[data-field="${name}"]`)!;
}

export async function type(fixture: ComponentFixture<unknown>, name: string, value: string) {
  const input = field(fixture, name);
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle(fixture);
}

/** Opens a section of the page by its row's button, as a member does. */
export async function openSection(
  fixture: ComponentFixture<unknown>,
  section: 'thresholds' | 'tax-ids' | 'lines' | 'sites',
) {
  toggleOf(fixture, section).click();
  await settle(fixture);
}

/** The button of a section's row that opens and closes it. */
export function toggleOf(fixture: ComponentFixture<unknown>, section: string): HTMLButtonElement {
  return (fixture.nativeElement as HTMLElement).querySelector(`#${section}-toggle`)!;
}

/** The Save button of a section, by its heading's id. */
export function saveOf(fixture: ComponentFixture<unknown>, heading: string): HTMLButtonElement {
  const section = (fixture.nativeElement as HTMLElement).querySelector(
    `section[aria-labelledby="${heading}"]`,
  )!;
  return Array.from(section.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === 'Save',
  )!;
}
