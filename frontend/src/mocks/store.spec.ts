import { current, save } from './store';

// A tab of the mock app keeps its fake data across reloads (ADR 0032), but never stays broken by it.
describe('mock data store', () => {
  beforeEach(() => sessionStorage.clear());

  async function reload() {
    vi.resetModules();
    return import('./store');
  }

  it('keeps the fake data across a reload of the tab', async () => {
    current().signedIn = 'someone';
    save();

    expect((await reload()).current().signedIn).toBe('someone');
  });

  it('starts over when what is stored cannot be read', async () => {
    save();
    expect(Object.keys(sessionStorage)).toHaveLength(1);
    for (const key of Object.keys(sessionStorage)) {
      sessionStorage.setItem(key, '{not json');
    }

    expect((await reload()).current().users.length).toBeGreaterThan(0);
  });

  it('starts over when data of an older shape is stored', async () => {
    sessionStorage.setItem('rechnum-mock', JSON.stringify({ scenario: 'filled' }));

    expect((await reload()).current().users.length).toBeGreaterThan(0);
  });
});
