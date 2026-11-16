import { InboxDocument, InboxState } from './inbox-state';

// The states the inbox is agreed in (ADR 0029) and tested in.

const ANNA = 'Anna Neumann';
const LEA = 'Lea Koch';
const TOBIAS = 'Tobias Weber';

const DOCUMENTS: InboxDocument[] = [
  {
    id: 'd1',
    fileName: 'RE-2026-11-4711.pdf',
    size: 182_000,
    uploadedBy: ANNA,
    uploadedAt: '2026-11-16T08:12:00Z',
    state: 'RECEIVED',
    doubt: null,
  },
  {
    id: 'd2',
    fileName: 'Rechnung_Bürobedarf_Kaiser_Nov.pdf',
    size: 94_000,
    uploadedBy: LEA,
    uploadedAt: '2026-11-16T07:40:00Z',
    state: 'RECEIVED',
    doubt: null,
  },
  {
    id: 'd3',
    fileName: 'RE-2026-11-4711 (1).pdf',
    size: 182_000,
    uploadedBy: TOBIAS,
    uploadedAt: '2026-11-15T16:03:00Z',
    state: 'NEEDS_ATTENTION',
    doubt: 'DUPLICATE',
  },
  {
    id: 'd4',
    fileName: 'Tankquittung_Aral_14-11.pdf',
    size: 1_240_000,
    uploadedBy: TOBIAS,
    uploadedAt: '2026-11-15T10:26:00Z',
    state: 'RECEIVED',
    doubt: null,
  },
  {
    id: 'd5',
    fileName: 'Miete_Dezember_2026.pdf',
    size: 75_000,
    uploadedBy: ANNA,
    uploadedAt: '2026-11-13T13:51:00Z',
    state: 'RECEIVED',
    doubt: null,
  },
];

const BASE: InboxState = {
  organizationName: 'Muster GmbH',
  tab: 'inbox',
  counts: { inbox: 5, attention: 1, trash: 1 },
  documents: DOCUMENTS,
  failure: null,
  canUpload: true,
};

export const INBOX_STATES = {
  filled: BASE,
  attention: {
    ...BASE,
    tab: 'attention',
    documents: DOCUMENTS.filter((document) => document.state === 'NEEDS_ATTENTION'),
  },
  trash: {
    ...BASE,
    tab: 'trash',
    documents: [
      {
        id: 'd6',
        fileName: 'Newsletter_November.pdf',
        size: 640_000,
        uploadedBy: LEA,
        uploadedAt: '2026-11-14T05:00:00Z',
        state: 'DISCARDED',
        doubt: null,
      },
    ],
  },
  empty: { ...BASE, counts: { inbox: 0, attention: 0, trash: 0 }, documents: [] },
  emptyAttention: {
    ...BASE,
    tab: 'attention',
    counts: { inbox: 4, attention: 0, trash: 0 },
    documents: [],
  },
  loading: { ...BASE, counts: null, documents: null },
  failed: {
    ...BASE,
    counts: null,
    documents: null,
    failure: 'Something went wrong on our side. Please try again in a few minutes.',
  },
  longTexts: {
    ...BASE,
    organizationName: 'Steuerberatungsgesellschaft Hoffmann-Schwarzenberger & Partner mbB',
    documents: [
      {
        id: 'l1',
        fileName:
          'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf',
        size: 19_800_000,
        uploadedBy: 'Maximiliane Wilhelmine von Hohenzollern-Sigmaringen',
        uploadedAt: '2026-11-16T08:12:00Z',
        state: 'NEEDS_ATTENTION',
        doubt: 'DUPLICATE',
      },
      ...DOCUMENTS.slice(0, 2),
    ],
  },
  readOnly: { ...BASE, canUpload: false },
} satisfies Record<string, InboxState>;
