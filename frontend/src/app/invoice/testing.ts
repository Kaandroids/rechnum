// The doubts the backend says stop an invoice (de.rechnum.invoice.Doubts, ADR 0062): what a test's
// invoice names among its `stops`, as the API gives them. The app itself never decides it.
const STOPPING = new Set([
  'REQUIRED_MISSING',
  'NOT_A_DATE',
  'IMPLAUSIBLE_DATE',
  'PERIOD_ENDS_BEFORE_IT_STARTS',
  'NOT_AN_AMOUNT',
  'AMBIGUOUS_AMOUNT',
  'NOT_A_RATE',
  'NOT_A_NUMBER',
  'AMBIGUOUS_NUMBER',
  'AMBIGUOUS_CURRENCY',
  'UNKNOWN_CURRENCY',
  'NOT_DAYS',
  'PAGE_WITHOUT_TEXT',
  'SEVERAL_CURRENCIES',
  'RATE_AND_TAX_DO_NOT_FIT',
  'RATES_DO_NOT_ADD_UP',
  'NET_AND_TAX_ARE_NOT_GROSS',
  'ADVANCES_DO_NOT_ADD_UP',
  'POSITIONS_DO_NOT_ADD_UP',
  'POSITIONS_CUT_OFF',
  'POSITION_WITHOUT_AMOUNT',
  'NEGATIVE_ON_AN_INVOICE',
  'NO_ACCOUNT',
  'NOT_IN_CHART',
]);

/** Those of these doubts that stop an invoice, as the backend names them in `stops`. */
export function stopsOf(doubts: string[]): string[] {
  return doubts.filter((doubt) => STOPPING.has(doubt));
}
