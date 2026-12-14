-- What kind of file a document is, found from its content at the upload (ADR 0069): a PDF, or an e-invoice as an XML
-- file. It names the type the original is downloaded as and how the analysis reads it. Every document before was a PDF.
alter table documents
    add column kind text not null default 'PDF',
    add constraint documents_kind_check check (kind in ('PDF', 'XML'));
-- The default only fills the rows before; a new row says what it is, or the insert fails.
alter table documents alter column kind drop default;
