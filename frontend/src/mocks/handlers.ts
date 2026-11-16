import { delay, http, HttpResponse } from 'msw';
import {
  AccountResponse,
  CompleteRegistrationRequest,
  CreateOrganizationRequest,
  LoginRequest,
  LoginResponse,
  RefreshRequest,
  RegisterRequest,
  RegistrationPreview,
  RegistrationTokenRequest,
  RequestPasswordResetRequest,
  ResetPasswordRequest,
  SelectOrganizationRequest,
  UserOrganization,
} from '../app/api';
import { MockData, MockUser, PERMISSIONS } from './data';
import { current, save } from './store';

// As long as the backend's (ADR 0006), so a session in mock mode refreshes as a real one does.
const EXPIRES_IN_SECONDS = 900;

/** Every fake answer, in the order MSW tries them. */
export function handlers(onMail: () => void) {
  return [
    // First for every call: a scenario that slows down or fails the API, then falls through to the
    // answer itself. Signing in still works when everything else fails, so the failures can be seen.
    http.all('/api/*', async ({ request }) => {
      const scenario = current().scenario;
      if (scenario === 'slow') {
        await delay(2500);
      }
      if (scenario === 'failed' && !new URL(request.url).pathname.startsWith('/api/auth/')) {
        return problem(500, 'Internal Server Error');
      }
      return undefined;
    }),

    http.post<never, LoginRequest, LoginResponse | Problem>(
      '/api/auth/login',
      async ({ request }) => {
        const { email } = await request.json();
        const user = byEmail(current(), email);
        if (!user) {
          return problem(401, 'Invalid email or password');
        }
        current().signedIn = user.id;
        save();
        return HttpResponse.json({ ...token(user.id, null), status: 'AUTHENTICATED' });
      },
    ),

    http.post<never, RefreshRequest>('/api/auth/refresh', async ({ request }) => {
      const data = current();
      if (!data.signedIn) {
        return problem(401, 'Invalid or expired session');
      }
      const { organizationId } = await request.json();
      if (organizationId && !membership(data, data.signedIn, organizationId)) {
        return problem(403, 'No access to this organization');
      }
      return HttpResponse.json(token(data.signedIn, organizationId ?? null));
    }),

    http.post<never, SelectOrganizationRequest>('/api/auth/organization', async ({ request }) => {
      const data = current();
      const caller = signedInUser(request);
      if (!caller) {
        return problem(401, 'Unauthorized');
      }
      const { organizationId } = await request.json();
      if (!membership(data, caller, organizationId)) {
        return problem(403, 'No access to this organization');
      }
      return HttpResponse.json(token(caller, organizationId));
    }),

    http.post('/api/auth/logout', () => {
      current().signedIn = null;
      save();
      return new HttpResponse(null, { status: 204 });
    }),

    http.post<never, RegisterRequest>('/api/auth/register', async ({ request }) => {
      const { email } = await request.json();
      const data = current();
      // As the backend: an existing account is told by email, never in the answer (no enumeration).
      if (byEmail(data, email)) {
        mail(data, email, 'You already have an account', null);
      } else {
        mail(data, email, 'Complete your registration', emailedLink(data, 'registration', email));
      }
      onMail();
      return new HttpResponse(null, { status: 202 });
    }),

    http.post<never, RegistrationTokenRequest, RegistrationPreview | Problem>(
      '/api/auth/registration-preview',
      async ({ request }) => {
        const pending = current().tokens[(await request.json()).token];
        return pending?.kind === 'registration'
          ? HttpResponse.json({ email: pending.email })
          : problem(400, 'Invalid or expired token');
      },
    ),

    http.post<never, CompleteRegistrationRequest>(
      '/api/auth/complete-registration',
      async ({ request }) => {
        const { token: value, firstName, lastName } = await request.json();
        const data = current();
        const pending = data.tokens[value];
        if (pending?.kind !== 'registration') {
          return problem(400, 'Invalid or expired token');
        }
        delete data.tokens[value];
        // As the backend: one account per address, so a second link for it no longer works.
        if (byEmail(data, pending.email)) {
          save();
          return problem(400, 'Invalid or expired token');
        }
        const user = {
          id: crypto.randomUUID(),
          email: pending.email,
          firstName: firstName ?? null,
          lastName: lastName ?? null,
        };
        data.users.push(user);
        // As the backend: completing the registration signs the new account in (ADR 0023).
        data.signedIn = user.id;
        save();
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post<never, RequestPasswordResetRequest>(
      '/api/auth/request-password-reset',
      async ({ request }) => {
        const { email } = await request.json();
        const data = current();
        if (byEmail(data, email)) {
          mail(data, email, 'Reset your password', emailedLink(data, 'reset', email));
          onMail();
        }
        return new HttpResponse(null, { status: 202 });
      },
    ),

    http.post<never, ResetPasswordRequest>('/api/auth/reset-password', async ({ request }) => {
      const { token: value } = await request.json();
      const data = current();
      const pending = data.tokens[value];
      if (pending?.kind !== 'reset') {
        return problem(400, 'Invalid or expired token');
      }
      delete data.tokens[value];
      // As the backend: a new password ends every session of the account.
      if (data.signedIn === byEmail(data, pending.email)?.id) {
        data.signedIn = null;
      }
      save();
      return new HttpResponse(null, { status: 204 });
    }),

    http.get<never, never, AccountResponse | Problem>('/api/account', ({ request }) => {
      const user = current().users.find((each) => each.id === signedInUser(request));
      return user
        ? HttpResponse.json({
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          })
        : problem(401, 'Unauthorized');
    }),

    http.get<never, never, UserOrganization[] | Problem>('/api/organizations', ({ request }) => {
      const data = current();
      const caller = signedInUser(request);
      if (!caller) {
        return problem(401, 'Unauthorized');
      }
      return HttpResponse.json(
        data.memberships
          .filter((each) => each.userId === caller)
          .map((each) => organizationOf(data, each.organizationId, each.role)),
      );
    }),

    http.post<never, CreateOrganizationRequest, UserOrganization | Problem>(
      '/api/organizations',
      async ({ request }) => {
        const data = current();
        const caller = signedInUser(request);
        if (!caller) {
          return problem(401, 'Unauthorized');
        }
        const organization = { id: crypto.randomUUID(), name: (await request.json()).name.trim() };
        data.organizations.push(organization);
        data.memberships.push({ userId: caller, organizationId: organization.id, role: 'OWNER' });
        save();
        return HttpResponse.json(organizationOf(data, organization.id, 'OWNER'), { status: 201 });
      },
    ),

    // Last: what is not faked yet says so, instead of reaching for a backend that is not there.
    http.all('/api/*', () => problem(501, 'Not faked in mock mode yet')),
  ];
}

interface Problem {
  type: string;
  title: string;
  status: number;
}

function problem(status: number, title: string) {
  return HttpResponse.json<Problem>(
    { type: 'about:blank', title, status },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function byEmail(data: MockData, email: string): MockUser | undefined {
  return data.users.find((user) => user.email.toLowerCase() === email.trim().toLowerCase());
}

function membership(data: MockData, userId: string, organizationId: string) {
  return data.memberships.find(
    (each) => each.userId === userId && each.organizationId === organizationId,
  );
}

function organizationOf(
  data: MockData,
  organizationId: string,
  role: UserOrganization.RoleEnum,
): UserOrganization {
  const organization = data.organizations.find((each) => each.id === organizationId)!;
  return { id: organization.id, name: organization.name, role, permissions: PERMISSIONS[role] };
}

function mail(data: MockData, to: string, subject: string, link: string | null): void {
  data.mails.unshift({ to, subject, link });
  save();
}

function emailedLink(data: MockData, kind: 'registration' | 'reset', email: string): string {
  const value = crypto.randomUUID();
  data.tokens[value] = { kind, email };
  const path = kind === 'registration' ? '/complete-registration' : '/reset-password';
  return `${path}?token=${value}`;
}

interface Claims {
  sub: string;
  org: string | null;
}

/** Shaped like the backend's tokens, which the frontend reads only the subject of; unsigned. */
function token(userId: string, organizationId: string | null) {
  const claims: Claims = { sub: userId, org: organizationId };
  const payload = btoa(JSON.stringify(claims))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { accessToken: `mock.${payload}.unsigned`, expiresIn: EXPIRES_IN_SECONDS };
}

function claimsOf(request: Request): Claims | null {
  const bearer = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  try {
    const payload = bearer!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)) as Claims;
  } catch {
    // No token, or not one of ours: the caller is not signed in.
    return null;
  }
}

/** The signed-in user the access token names, if the session has not ended since. */
function signedInUser(request: Request): string | null {
  const sub = claimsOf(request)?.sub ?? null;
  return sub && sub === current().signedIn ? sub : null;
}
