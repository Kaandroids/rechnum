import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { UserOrganization } from '../api';

export function organization(id: string, name: string): UserOrganization {
  return { id, name, role: 'OWNER', permissions: ['VIEW_ORGANIZATION'] };
}

export function answerSelection(organizationId: string) {
  TestBed.inject(HttpTestingController)
    .expectOne(
      (request) =>
        request.url === '/api/auth/organization' && request.body?.organizationId === organizationId,
    )
    .flush({ accessToken: `access-${organizationId}`, expiresIn: 900 });
}
