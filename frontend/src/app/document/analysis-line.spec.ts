import { AnalysisResult, DocumentSummary } from '../api';
import { actionReasonText, analysisLine } from './analysis-line';

const say = (result: Omit<AnalysisResult, 'documentId'>) =>
  analysisLine({ documentId: 'doc-1', ...result }).text;

describe('analysisLine', () => {
  it('names an invoice by what the document says of it', () => {
    expect(say({ state: 'INVOICE', number: 'RE-1', sender: 'Kaiser GmbH' })).toBe(
      'Invoice RE-1 · Kaiser GmbH',
    );
    expect(say({ state: 'INVOICE', number: 'RE-1' })).toBe('Invoice RE-1');
    expect(say({ state: 'INVOICE', sender: 'Kaiser GmbH' })).toBe(
      'Invoice without a number · Kaiser GmbH',
    );
  });

  it('says what a document was taken for, and nothing more when the kind is unknown', () => {
    expect(say({ state: 'NOT_AN_INVOICE', kind: 'ANGEBOT' })).toBe('Not an invoice: Quotation');
    expect(say({ state: 'NOT_AN_INVOICE' })).toBe('Not an invoice');
  });

  // Trying again would not help: the member learns what to change about the file (ADR 0040).
  it('says why a file cannot be analysed', () => {
    expect(
      [
        'ENCRYPTED',
        'BROKEN',
        'TOO_MANY_PAGES',
        'TOO_LARGE',
        'STOPS_THE_WORKER',
        'A_NEW_REASON',
      ].map((reason) => say({ state: 'CANNOT_BE_ANALYSED', reason })),
    ).toEqual([
      'Cannot be analysed: the file is protected by a password.',
      'Cannot be analysed: the file is damaged.',
      'Cannot be analysed: the file has too many pages.',
      'Cannot be analysed: the file is too large or too complex.',
      'Cannot be analysed: the file is too large or too complex.',
      'Cannot be analysed.',
    ]);
  });
});

describe('actionReasonText', () => {
  const document = (actionReason: DocumentSummary['actionReason']) =>
    ({ actionReason }) as DocumentSummary;

  it('says why the analysis stopped a document, and nothing for one it did not', () => {
    expect(actionReasonText(document('NOT_AN_INVOICE'), 'MAHNUNG')).toBe(
      'Not an invoice: Reminder',
    );
    expect(actionReasonText(document('SEVERAL_DOCUMENTS'))).toBe(
      'Several documents in one file: please upload them one by one',
    );
    expect(actionReasonText(document(null))).toBeNull();
  });
});
