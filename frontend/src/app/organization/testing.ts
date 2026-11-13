import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { UserOrganization } from '../api';
import { accessToken } from '../auth/testing';

export function organization(id: string, name: string): UserOrganization {
  return { id, name, role: 'OWNER', permissions: ['VIEW_ORGANIZATION'] };
}

export function answerSelection(organizationId: string, userId = 'user-1') {
  TestBed.inject(HttpTestingController)
    .expectOne(
      (request) =>
        request.url === '/api/auth/organization' && request.body?.organizationId === organizationId,
    )
    .flush({ accessToken: accessToken(userId, organizationId), expiresIn: 900 });
}
