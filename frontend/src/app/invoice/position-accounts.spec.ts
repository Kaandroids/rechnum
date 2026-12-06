import { InvoiceDetail, PositionAccount } from '../api';
import { accountsNeedAction, keyLabel, rowAccount } from './position-accounts';
import { stopsOf } from './testing';

function account(place: number, details: Partial<PositionAccount> = {}): PositionAccount {
  return {
    place,
    account: '4930',
    bookingKey: '401',
    confidence: 90,
    reason: 'Grund.',
    candidates: [],
    doubts: [],
    chosenByPerson: false,
    ...details,
    stops: details.stops ?? stopsOf(details.doubts ?? []),
  };
}

function invoice(details: Partial<InvoiceDetail>): InvoiceDetail {
  return { accountAssignment: 'DONE', accounts: [], ...details } as InvoiceDetail;
}

describe('position accounts', () => {
  it('names a key rechnum knows, and one it does not by its number', () => {
    expect(keyLabel('401')).toBe('401 · Input tax 19 %');
    expect(keyLabel('999')).toBe('999');
  });

  // As the backend judges it (PositionAccounts.needAction, #490).
  it('needs action for a doubt that stops, an assignment waiting or under way, or a position left without one', () => {
    const fine = [account(0), account(1)];
    expect(accountsNeedAction(invoice({ accounts: fine }), [0, 1])).toBe(false);
    expect(
      accountsNeedAction(
        invoice({ accounts: [account(0), account(1, { account: null, doubts: ['NO_ACCOUNT'] })] }),
        [0, 1],
      ),
    ).toBe(true);
    // An account chosen with little confidence is information: it holds nothing (ADR 0062).
    expect(
      accountsNeedAction(
        invoice({
          accounts: [account(0), account(1, { doubts: ['LOW_CONFIDENCE', 'KEY_RATE_ASSUMED'] })],
        }),
        [0, 1],
      ),
    ).toBe(false);
    expect(accountsNeedAction(invoice({ accounts: [account(0)] }), [0, 1])).toBe(true);
    expect(
      accountsNeedAction(
        invoice({
          accountAssignment: 'FAILED',
          accounts: [account(0), account(1, { account: null })],
        }),
        [0, 1],
      ),
    ).toBe(true);
    expect(
      accountsNeedAction(invoice({ accountAssignment: 'RUNNING', accounts: fine }), [0, 1]),
    ).toBe(true);
    expect(accountsNeedAction(invoice({ accountAssignment: 'WAITING' }), [0, 1])).toBe(true);
    // Recorded before rechnum assigned accounts: none is asked for.
    expect(accountsNeedAction(invoice({ accountAssignment: 'NONE' }), [0, 1])).toBe(false);
  });

  it('shows an account without the chart by its number alone', () => {
    const shown = rowAccount(
      account(0, { candidates: [{ account: '4930', similarity: 60, earlier: false }] }),
      null,
    );
    expect(shown.name).toBeNull();
    expect(shown.key).toBe('401');
    expect(shown.candidates).toEqual([
      { number: '4930', name: null, similarity: 60, chosen: true, earlier: false },
    ]);
  });
});
