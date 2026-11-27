import { HttpTestingController } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Category, ChartAccount, Charts, Permission } from '../api';
import { authPageProviders, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization } from '../organization/testing';

export const CHARTS = '/api/organizations/current/charts';
export const CHART_IN_USE = '/api/organizations/current/settings/chart';
export const OWNER: Permission[] = [...ACCOUNTANT, 'UPDATE_ORGANIZATION'];

export function account(details: Partial<ChartAccount> = {}): ChartAccount {
  return {
    number: '4930',
    name: 'Bürobedarf',
    category: 'EXPENSE',
    description: 'Verbrauchsmaterial für das Büro.',
    fitsFor: ['Papier', 'Toner'],
    notFor: ['Drucker über 800 €'],
    automatic: false,
    changed: false,
    own: false,
    unused: false,
    ...details,
  };
}

/** A standard's accounts, as the page lists them. */
export const ACCOUNTS: ChartAccount[] = [
  account({
    number: '0420',
    name: 'Büroeinrichtung',
    category: 'FIXED_ASSET',
    description: 'Möbel und Geräte über 800 €.',
  }),
  account({
    number: '1576',
    name: 'Abziehbare Vorsteuer 19 %',
    category: 'NOT_FOR_POSITIONS',
    automatic: true,
  }),
  account(),
  account({ number: '8400', name: 'Erlöse 19 % USt', category: 'REVENUE', automatic: true }),
];

/** A copy's: one changed, one of its own, one not used. */
export const COPY_ACCOUNTS: ChartAccount[] = [
  ACCOUNTS[0],
  ACCOUNTS[1],
  account({ name: 'Bürobedarf und Druckerzubehör', changed: true }),
  account({ number: '4985', name: 'Werkzeuge', unused: true }),
  account({ number: '4989', name: 'Fahrradzubehör Werkstatt', own: true }),
];

const NORMAL: Category.KindsEnum[] = ['RECHNUNG', 'SCHLUSSRECHNUNG', 'QUITTUNG', 'GUTSCHRIFT'];
const ADVANCE: Category.KindsEnum[] = ['ANZAHLUNGSRECHNUNG', 'ABSCHLAGSRECHNUNG'];

/** rechnum's categories, as the backend says them (ADR 0057). */
export const CATEGORIES: Category[] = [
  { code: 'EXPENSE', name: 'Ausgabe', invoices: ['INCOMING'], kinds: NORMAL },
  {
    code: 'FIXED_ASSET',
    name: 'Anlagevermögen',
    invoices: ['INCOMING'],
    kinds: [...NORMAL, ...ADVANCE],
  },
  { code: 'REVENUE', name: 'Einnahme', invoices: ['OUTGOING'], kinds: NORMAL },
  {
    code: 'PREPAYMENT_MADE',
    name: 'Geleistete Anzahlungen',
    invoices: ['INCOMING'],
    kinds: ADVANCE,
  },
  {
    code: 'PREPAYMENT_RECEIVED',
    name: 'Erhaltene Anzahlungen',
    invoices: ['OUTGOING'],
    kinds: ADVANCE,
  },
  {
    code: 'REDUCTION_RECEIVED',
    name: 'Erhaltene Minderungen',
    invoices: ['INCOMING'],
    kinds: ['RECHNUNGSKORREKTUR'],
  },
  {
    code: 'REDUCTION_GRANTED',
    name: 'Gewährte Minderungen',
    invoices: ['OUTGOING'],
    kinds: ['RECHNUNGSKORREKTUR'],
  },
  {
    code: 'OTHER_BALANCE',
    name: 'Sonstige Vermögens- und Schuldposten',
    invoices: ['INCOMING', 'OUTGOING'],
    kinds: NORMAL,
  },
  { code: 'NOT_FOR_POSITIONS', name: 'Kein Positionskonto', invoices: [], kinds: [] },
];

export function charts(details: Partial<Charts> = {}): Charts {
  return {
    standards: [
      { chart: 'SKR03', offered: true, accounts: 1101 },
      { chart: 'SKR04', offered: false, accounts: 0 },
    ],
    copies: [
      {
        id: 'copy-1',
        name: 'SKR 03 Fahrradwerkstatt',
        standard: 'SKR03',
        changed: 1,
        own: 1,
        unused: 1,
      },
    ],
    categories: CATEGORIES,
    ...details,
  };
}

/** A page of the charts for a member with these rights, nothing answered yet. */
export async function renderPage<T>(
  page: Type<T>,
  permissions: Permission[] = OWNER,
  inputs: Record<string, string> = {},
): Promise<{ fixture: ComponentFixture<T>; http: HttpTestingController }> {
  TestBed.configureTestingModule({ providers: authPageProviders });
  await signIn('user-1');
  const http = TestBed.inject(HttpTestingController);
  const selected = TestBed.inject(Organizations).selectAny();
  http
    .expectOne('/api/organizations')
    .flush([{ ...organization('org-1', 'Muster GmbH'), permissions }]);
  await Promise.resolve();
  answerSelection('org-1');
  await selected;
  const fixture = TestBed.createComponent(page);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  return { fixture, http };
}
