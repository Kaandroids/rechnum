import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Permission, UserOrganization } from '../api';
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

// The permissions of each role as the backend's Role gives them (ADR 0022, ADR 0026): the app
// never maps roles itself, so tests stand in for the server's answer with these.
// TODO(#300): decide whether something keeps them in step with Role.java.
export const VIEWER: Permission[] = ['VIEW_ORGANIZATION', 'VIEW_DOCUMENTS'];
export const ACCOUNTANT: Permission[] = [...VIEWER, 'EDIT_DOCUMENTS'];
export const ADMIN: Permission[] = [
  ...ACCOUNTANT,
  'UPDATE_ORGANIZATION',
  'MANAGE_MEMBERS',
  'VIEW_AUDIT_LOG',
  'DELETE_DOCUMENTS',
];
export const OWNER: Permission[] = [...ADMIN, 'MANAGE_OWNERS'];
