import { setupServer } from 'msw/node';
import { handlers } from './handlers';
import { start } from './store';

// The fake backend answers as the real one does (ADR 0032), so what is agreed in mock mode holds
// once the screen meets the backend.
describe('mock mode answers', () => {
  const server = setupServer(...handlers(() => undefined));
  const mails: number[] = [];

  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
  afterAll(() => server.close());
  beforeEach(() => {
    sessionStorage.clear();
    start('filled');
    mails.length = 0;
  });

  const api = (path: string, body?: unknown, token?: string) =>
    // Relative paths in the handlers mean the page's own origin, as in the browser.
    fetch(`${location.origin}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function signIn(email: string): Promise<string> {
    const response = await api('/api/auth/login', { email, password: 'anything' });
    return ((await response.json()) as { accessToken: string }).accessToken;
  }

  it('signs in any known address with any password, and no other', async () => {
    expect(
      (await api('/api/auth/login', { email: 'inhaber@rechnum.test', password: 'x' })).status,
    ).toBe(200);
    expect(
      (await api('/api/auth/login', { email: 'nobody@rechnum.test', password: 'x' })).status,
    ).toBe(401);
  });

  it('refreshes only a session that is signed in', async () => {
    expect((await api('/api/auth/refresh', {})).status).toBe(401);

    const token = await signIn('inhaber@rechnum.test');
    expect((await api('/api/auth/refresh', {})).status).toBe(200);

    await api('/api/auth/logout', {}, token);
    expect((await api('/api/auth/refresh', {})).status).toBe(401);
  });

  it('lets people work only in organizations they belong to, with the permissions of their role', async () => {
    const token = await signIn('leser@rechnum.test');
    const organizations = (await (await api('/api/organizations', undefined, token)).json()) as {
      id: string;
      permissions: string[];
    }[];

    expect(organizations).toHaveLength(1);
    expect(organizations[0].permissions).toEqual(['VIEW_ORGANIZATION']);
    expect(
      (await api('/api/auth/organization', { organizationId: organizations[0].id }, token)).status,
    ).toBe(200);
    expect(
      (
        await api(
          '/api/auth/organization',
          { organizationId: '00000000-0000-4000-8000-000000000102' },
          token,
        )
      ).status,
    ).toBe(403);
  });

  it('grants each role the permissions the backend grants it (ADR 0022)', async () => {
    const permissionsIn = async (email: string) => {
      const token = await signIn(email);
      const all = (await (await api('/api/organizations', undefined, token)).json()) as {
        name: string;
        permissions: string[];
      }[];
      return all.find((each) => each.name === 'Muster GmbH')!.permissions;
    };

    expect(await permissionsIn('leser@rechnum.test')).toEqual(['VIEW_ORGANIZATION']);
    expect(await permissionsIn('buchhaltung@rechnum.test')).toEqual(['VIEW_ORGANIZATION']);
    expect(await permissionsIn('admin@rechnum.test')).toEqual([
      'VIEW_ORGANIZATION',
      'UPDATE_ORGANIZATION',
      'MANAGE_MEMBERS',
      'VIEW_AUDIT_LOG',
    ]);
    expect(await permissionsIn('inhaber@rechnum.test')).toEqual([
      'VIEW_ORGANIZATION',
      'UPDATE_ORGANIZATION',
      'MANAGE_MEMBERS',
      'VIEW_AUDIT_LOG',
      'MANAGE_OWNERS',
    ]);
  });

  it('fails everything but signing in in the failed scenario', async () => {
    start('failed');
    const token = await signIn('inhaber@rechnum.test');

    expect(token).toBeTruthy();
    expect((await api('/api/organizations', undefined, token)).status).toBe(500);
  });

  it('says what is not faked yet instead of reaching for a backend', async () => {
    const token = await signIn('inhaber@rechnum.test');

    expect((await api('/api/organizations/current/members', undefined, token)).status).toBe(501);
  });
});
