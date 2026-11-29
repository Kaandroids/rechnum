import { ChartAccount, InvoiceDetail, PositionAccount } from '../api';

/**
 * DATEV's three-digit tax keys (Steuerschlüssel-Tabelle 2027, Dok.-Nr. 0907055) a person picks
 * among in "Bearbeiten" (ADR 0053): input and output tax, every case of § 13b UStG, an
 * intra-community acquisition. The backend takes any three digits; these are the ones rechnum's
 * cases use.
 */
export const BOOKING_KEYS: { key: string; label: () => string }[] = [
  { key: '401', label: () => $localize`:booking key:Input tax 19 %` },
  { key: '402', label: () => $localize`:booking key:Input tax 7 %` },
  { key: '101', label: () => $localize`:booking key:Output tax 19 %` },
  { key: '102', label: () => $localize`:booking key:Output tax 7 %` },
  { key: '501', label: () => $localize`:booking key:§ 13b, every case, 19 %` },
  { key: '502', label: () => $localize`:booking key:§ 13b, every case, 7 %` },
  { key: '506', label: () => $localize`:booking key:§ 13b, other service from the EU, 19 %` },
  { key: '507', label: () => $localize`:booking key:§ 13b, other service from the EU, 7 %` },
  { key: '511', label: () => $localize`:booking key:§ 13b, foreign business, 19 %` },
  { key: '512', label: () => $localize`:booking key:§ 13b, foreign business, 7 %` },
  { key: '521', label: () => $localize`:booking key:§ 13b, real estate transfer tax, 19 %` },
  { key: '526', label: () => $localize`:booking key:§ 13b, construction work, 19 %` },
  { key: '527', label: () => $localize`:booking key:§ 13b, construction work, 7 %` },
  { key: '531', label: () => $localize`:booking key:§ 13b, gas and electricity from abroad, 19 %` },
  { key: '536', label: () => $localize`:booking key:§ 13b, gas and electricity at home, 19 %` },
  { key: '541', label: () => $localize`:booking key:§ 13b, greenhouse gas certificates, 19 %` },
  { key: '546', label: () => $localize`:booking key:§ 13b, scrap and waste, 19 %` },
  { key: '551', label: () => $localize`:booking key:§ 13b, building cleaning, 19 %` },
  { key: '556', label: () => $localize`:booking key:§ 13b, gold, 19 %` },
  { key: '701', label: () => $localize`:booking key:Intra-community acquisition 19 %` },
  { key: '702', label: () => $localize`:booking key:Intra-community acquisition 7 %` },
];

/** "401 · Input tax 19 %"; a key rechnum does not name, by its number alone. */
export function keyLabel(key: string): string {
  const known = BOOKING_KEYS.find((each) => each.key === key);
  return known ? `${key} · ${known.label()}` : key;
}

/**
 * Whether the invoice's positions show accounts: once an assignment ran, or a person chose one.
 * One recorded before rechnum assigned accounts shows none.
 */
export function showsAccounts(invoice: InvoiceDetail): boolean {
  return invoice.accountAssignment !== 'NONE' || (invoice.accounts ?? []).length > 0;
}

/** The accounts of the chart in use, by number. */
export type Chart = ReadonlyMap<string, ChartAccount>;

/** A position's account as its line and its details show it. */
export interface RowAccount {
  /** Null while it has none: being chosen, or none fits. */
  number: string | null;
  /** From the chart in use; null while the chart is not loaded, or for a number it lacks. */
  name: string | null;
  /** "A" on an automatic account, the three digits, or null for none. */
  key: string | null;
  automatic: boolean;
  /** The analysis's, in percent; null for an account a person chose. */
  confidence: number | null;
  chosenByPerson: boolean;
  /** How the analysis described the position, for "Warum?". */
  description: string | null;
  reason: string;
  candidates: {
    number: string;
    name: string | null;
    /** Of the account to the description, in percent; null for an earlier choice no search compares. */
    similarity: number | null;
    chosen: boolean;
    /** A person chose it for a similar position of the same supplier before (ADR 0053). */
    earlier: boolean;
  }[];
}

/** The account kept for a position's place, if it still stands for what the position says. */
export function accountAt(invoice: InvoiceDetail, place: number): PositionAccount | undefined {
  return (invoice.accounts ?? []).find((account) => account.place === place);
}

export function rowAccount(account: PositionAccount, chart: Chart | null): RowAccount {
  const number = account.account ?? null;
  const known = number ? chart?.get(number) : undefined;
  const automatic = known?.automatic ?? false;
  return {
    number,
    name: known?.name ?? null,
    key: automatic && !account.bookingKey ? 'A' : (account.bookingKey ?? null),
    automatic,
    // A person's account is no model's guess, as a person's value is not (ADR 0045).
    confidence: account.chosenByPerson ? null : account.confidence,
    chosenByPerson: account.chosenByPerson,
    description: account.description ?? null,
    reason: account.reason,
    // A person's earlier choices first: how the organization books such a position; then the nearest.
    candidates: [
      ...account.candidates.filter((candidate) => candidate.earlier),
      ...account.candidates.filter((candidate) => !candidate.earlier),
    ].map((candidate) => ({
      number: candidate.account,
      name: chart?.get(candidate.account)?.name ?? null,
      // One of a category no search compares comes without a similarity, sent as 0 (#494).
      similarity: candidate.earlier && candidate.similarity === 0 ? null : candidate.similarity,
      chosen: candidate.account === number,
      earlier: candidate.earlier,
    })),
  };
}

/**
 * Whether a position's account keeps the invoice from being checked, as the backend judges it
 * (PositionAccounts.needAction, #490): one has a doubt that stops it (ADR 0062), the assignment waits
 * for the reading or is under way, or it ended and left a position without an account.
 */
export function accountsNeedAction(invoice: InvoiceDetail, places: number[]): boolean {
  const accounts = invoice.accounts ?? [];
  if (accounts.some((account) => account.stops.length > 0)) {
    return true;
  }
  switch (invoice.accountAssignment) {
    case 'WAITING':
    case 'RUNNING':
      return true;
    case 'DONE':
    case 'FAILED': {
      const assigned = new Set(
        accounts.filter((account) => account.account).map((account) => account.place),
      );
      return places.some((place) => !assigned.has(place));
    }
    default:
      return false;
  }
}
