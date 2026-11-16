import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { AccountResponse, UserOrganization } from '../api';

/** The user and organizations the gallery draws the shell with (ADR 0029). */
export const GALLERY_USER: AccountResponse = {
  email: 'anna@muster-gmbh.de',
  firstName: 'Anna',
  lastName: 'Neumann',
};

export const GALLERY_ORGANIZATIONS: UserOrganization[] = [
  {
    id: 'gallery-muster',
    name: 'Muster GmbH',
    role: 'OWNER',
    permissions: [
      'VIEW_ORGANIZATION',
      'UPDATE_ORGANIZATION',
      'MANAGE_MEMBERS',
      'VIEW_AUDIT_LOG',
      'MANAGE_OWNERS',
    ],
  },
  {
    id: 'gallery-mueller',
    name: 'Müller Bau GmbH',
    role: 'ACCOUNTANT',
    permissions: ['VIEW_ORGANIZATION'],
  },
];

/**
 * Answers the few calls the shell makes, so screens are drawn in it without a backend or a
 * sign-in. Screens themselves are given their states directly and call nothing; any other call
 * fails, so a view that reaches for the API shows up at once.
 */
export const galleryApi: HttpInterceptorFn = (request) => {
  const answer = (body: unknown) => of(new HttpResponse({ status: 200, body }));
  switch (`${request.method} ${request.url}`) {
    case 'POST /api/auth/refresh':
    case 'POST /api/auth/organization': {
      const organization =
        (request.body as { organizationId?: string } | null)?.organizationId ??
        GALLERY_ORGANIZATIONS[0].id;
      return answer({ accessToken: galleryToken(organization), expiresIn: 900 });
    }
    case 'GET /api/organizations':
      return answer(GALLERY_ORGANIZATIONS);
    case 'GET /api/account':
      return answer(GALLERY_USER);
    default:
      return throwError(
        () => new Error(`The gallery does not answer ${request.method} ${request.url}`),
      );
  }
};

/** Unsigned and shaped like the backend's: the frontend reads only its subject. */
function galleryToken(organization: string): string {
  const payload = btoa(JSON.stringify({ sub: 'gallery-user', org: organization }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `gallery.${payload}.unsigned`;
}
