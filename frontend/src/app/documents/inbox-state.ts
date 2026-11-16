/** The views of the inbox (ADR 0031): documents to work on, those in doubt, and the trash. */
export type InboxTab = 'inbox' | 'attention' | 'trash';

/** A document as the inbox lists it. */
export interface InboxDocument {
  id: string;
  fileName: string;
  /** In bytes. */
  size: number;
  /** Who uploaded it, by name or, without one, by email address. */
  uploadedBy: string;
  uploadedAt: string;
  state: 'RECEIVED' | 'NEEDS_ATTENTION' | 'DISCARDED';
  /** Why it needs attention: so far only a possible duplicate (ADR 0031). */
  doubt: 'DUPLICATE' | null;
}

/** Everything the inbox draws; the container loads it, the gallery fixes it (ADR 0029). */
export interface InboxState {
  organizationName: string;
  tab: InboxTab;
  /** Per view; null while they are loading. */
  counts: Record<InboxTab, number> | null;
  /** The documents of the chosen view, newest first; null while they are loading. */
  documents: InboxDocument[] | null;
  /** Why the documents could not be loaded. */
  failure: string | null;
  /** Whether the user may upload (`EDIT_DOCUMENTS`). */
  canUpload: boolean;
}
