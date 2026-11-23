import { AnalysisResult, DocumentSummary } from '../api';
import { kindLabel } from '../invoice/invoice-format';

/** How a line reads at a glance: under way, an invoice, something to do, or a failure. */
export type AnalysisMark = 'analysing' | 'invoice' | 'attention' | 'failed';

/** What the analysis made of a document, in one line (#348, design canvas version 121, "Eingang"). */
export interface AnalysisLine {
  mark: AnalysisMark;
  text: string;
}

export function analysisLine(result: AnalysisResult): AnalysisLine {
  switch (result.state) {
    case 'ANALYSING':
      return { mark: 'analysing', text: $localize`Being analysed…` };
    case 'INVOICE':
      return { mark: 'invoice', text: invoiceText(result) };
    case 'NOT_AN_INVOICE':
      return { mark: 'attention', text: notAnInvoice(result.kind) };
    case 'SEVERAL_DOCUMENTS':
      return { mark: 'attention', text: SEVERAL_DOCUMENTS() };
    case 'FAILED':
      return { mark: 'failed', text: $localize`The analysis failed.` };
    case 'CANNOT_BE_ANALYSED':
      return { mark: 'failed', text: cannotBeAnalysed(result.reason) };
  }
}

/**
 * Whether the analysis stopped a document for a person (ADR 0043): as the document says, or as its
 * analysis says once it settled after the document was read.
 */
export function stoppedByAnalysis(
  document: DocumentSummary,
  result?: AnalysisResult | null,
): boolean {
  return (
    !!document.actionReason ||
    result?.state === 'NOT_AN_INVOICE' ||
    result?.state === 'SEVERAL_DOCUMENTS'
  );
}

/** Why a document the analysis stopped needs a person, as far as the document itself says. */
export function actionReasonText(document: DocumentSummary, kind?: string | null): string | null {
  switch (document.actionReason) {
    case 'NOT_AN_INVOICE':
      return notAnInvoice(kind);
    case 'SEVERAL_DOCUMENTS':
      return SEVERAL_DOCUMENTS();
    default:
      return null;
  }
}

const SEVERAL_DOCUMENTS = () =>
  $localize`Several documents in one file: please upload them one by one`;

function notAnInvoice(kind: string | null | undefined): string {
  const label = kindLabel(kind);
  return label ? $localize`Not an invoice: ${label}:kind:` : $localize`Not an invoice`;
}

/** "Invoice RE-2026-11-4711 · Kaiser Bürobedarf GmbH", as far as the document says it. */
function invoiceText(result: AnalysisResult): string {
  const invoice = result.number
    ? $localize`Invoice ${result.number}:number:`
    : $localize`Invoice without a number`;
  return result.sender ? `${invoice} · ${result.sender}` : invoice;
}

/** Trying again would not help (ADR 0040): the member learns what to change about the file. */
function cannotBeAnalysed(reason: string | null | undefined): string {
  switch (reason) {
    case 'ENCRYPTED':
      return $localize`Cannot be analysed: the file is protected by a password.`;
    case 'BROKEN':
      return $localize`Cannot be analysed: the file is damaged.`;
    case 'TOO_MANY_PAGES':
      return $localize`Cannot be analysed: the file has too many pages.`;
    case 'TOO_LARGE':
    case 'STOPS_THE_WORKER':
      return $localize`Cannot be analysed: the file is too large or too complex.`;
    default:
      return $localize`Cannot be analysed.`;
  }
}
