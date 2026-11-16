import { Permission, UserOrganization } from '../app/api';

export type Role = UserOrganization.RoleEnum;

export interface MockUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

export interface MockOrganization {
  id: string;
  name: string;
}

export interface MockMembership {
  userId: string;
  organizationId: string;
  role: Role;
}

/** A link the real app would have sent by email; the band shows it instead. */
export interface MockMail {
  to: string;
  subject: string;
  link: string | null;
}

/** Everything the fake backend knows, kept in the tab's storage of the mock app (ADR 0032). */
export interface MockData {
  scenario: Scenario;
  users: MockUser[];
  organizations: MockOrganization[];
  memberships: MockMembership[];
  /** Who is signed in: the fake stand-in for the refresh cookie. */
  signedIn: string | null;
  /** Emailed tokens that are still valid, by token. */
  tokens: Record<string, { kind: 'registration' | 'reset'; email: string }>;
  mails: MockMail[];
}

export const SCENARIOS = ['filled', 'empty', 'slow', 'failed', 'long'] as const;
export type Scenario = (typeof SCENARIOS)[number];

// As the backend grants them: each role has the permissions of the one below it (ADR 0022).
const VIEWER: Permission[] = ['VIEW_ORGANIZATION'];
const ACCOUNTANT: Permission[] = [...VIEWER];
const ADMIN: Permission[] = [
  ...ACCOUNTANT,
  'UPDATE_ORGANIZATION',
  'MANAGE_MEMBERS',
  'VIEW_AUDIT_LOG',
];
const OWNER: Permission[] = [...ADMIN, 'MANAGE_OWNERS'];
export const PERMISSIONS: Record<Role, Permission[]> = {
  VIEWER,
  ACCOUNTANT,
  ADMIN,
  OWNER,
};

export const MOCK_DOMAIN = 'rechnum.test';

const ANNA = '00000000-0000-4000-8000-000000000001';
const TOBIAS = '00000000-0000-4000-8000-000000000002';
const LEA = '00000000-0000-4000-8000-000000000003';
const JONAS = '00000000-0000-4000-8000-000000000004';
const MIA = '00000000-0000-4000-8000-000000000005';
const MUSTER = '00000000-0000-4000-8000-000000000101';
const MUELLER = '00000000-0000-4000-8000-000000000102';

/**
 * The people to sign in as, one per role, with any password. The address says the role in Muster
 * GmbH, the organization each scenario is about.
 */
export const SIGN_IN_AS: { email: string; role: string }[] = [
  { email: `inhaber@${MOCK_DOMAIN}`, role: 'owner' },
  { email: `admin@${MOCK_DOMAIN}`, role: 'admin' },
  { email: `buchhaltung@${MOCK_DOMAIN}`, role: 'accountant' },
  { email: `leser@${MOCK_DOMAIN}`, role: 'viewer' },
  { email: `neu@${MOCK_DOMAIN}`, role: 'no organization yet' },
];

export function seed(scenario: Scenario): MockData {
  const long = scenario === 'long';
  const users: MockUser[] = [
    long
      ? {
          id: ANNA,
          email: `inhaber@${MOCK_DOMAIN}`,
          firstName: 'Maximiliane Wilhelmine',
          lastName: 'von Hohenzollern-Sigmaringen',
        }
      : { id: ANNA, email: `inhaber@${MOCK_DOMAIN}`, firstName: 'Anna', lastName: 'Neumann' },
    { id: TOBIAS, email: `admin@${MOCK_DOMAIN}`, firstName: 'Tobias', lastName: 'Weber' },
    { id: LEA, email: `buchhaltung@${MOCK_DOMAIN}`, firstName: 'Lea', lastName: 'Koch' },
    // Without a name, as people invited before names were asked for: shown by email address.
    { id: JONAS, email: `leser@${MOCK_DOMAIN}`, firstName: null, lastName: null },
    { id: MIA, email: `neu@${MOCK_DOMAIN}`, firstName: 'Mia', lastName: 'Schulz' },
  ];
  const organizations: MockOrganization[] = [
    {
      id: MUSTER,
      name: long
        ? 'Steuerberatungsgesellschaft Hoffmann-Schwarzenberger & Partner mbB'
        : 'Muster GmbH',
    },
    { id: MUELLER, name: 'Müller Bau GmbH' },
  ];
  const memberships: MockMembership[] =
    scenario === 'empty'
      ? [
          { userId: ANNA, organizationId: MUSTER, role: 'OWNER' },
          { userId: TOBIAS, organizationId: MUSTER, role: 'ADMIN' },
          { userId: LEA, organizationId: MUSTER, role: 'ACCOUNTANT' },
          { userId: JONAS, organizationId: MUSTER, role: 'VIEWER' },
        ]
      : [
          { userId: ANNA, organizationId: MUSTER, role: 'OWNER' },
          { userId: TOBIAS, organizationId: MUSTER, role: 'ADMIN' },
          { userId: LEA, organizationId: MUSTER, role: 'ACCOUNTANT' },
          { userId: JONAS, organizationId: MUSTER, role: 'VIEWER' },
          { userId: ANNA, organizationId: MUELLER, role: 'ACCOUNTANT' },
          { userId: TOBIAS, organizationId: MUELLER, role: 'OWNER' },
        ];
  return { scenario, users, organizations, memberships, signedIn: null, tokens: {}, mails: [] };
}
