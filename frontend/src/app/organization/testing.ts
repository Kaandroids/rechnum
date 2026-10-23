import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { UserOrganization } from '../api';
import { Session } from '../auth/session';

export function organization(id: string, name: string): UserOrganization {
  return { id, name, role: 'OWNER', permissions: ['VIEW_ORGANIZATION'] };
}

export async function signIn() {
  const session = TestBed.inject(Session);
  const http = TestBed.inject(HttpTestingController);
  const login = session.login('anna@example.com', 'correct horse battery');
  http
    .expectOne('/api/auth/login')
    .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
  await login;
}

export function answerSelection(organizationId: string) {
  TestBed.inject(HttpTestingController)
    .expectOne(
      (request) =>
        request.url === '/api/auth/organization' && request.body?.organizationId === organizationId,
    )
    .flush({ accessToken: `access-${organizationId}`, expiresIn: 900 });
}

/** Lets the awaited calls of a page continue, which `whenStable` does not wait for. */
export async function settle(fixture: ComponentFixture<unknown>) {
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
}
