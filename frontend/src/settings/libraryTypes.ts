export const libraryPath = '/api/vinhgpt/library';

export const publicationScopes = [
  'public',
  'staff_only',
  'admin_only',
] as const;
export const libraryCategories = [
  'training',
  'student_affairs',
  'tuition_scholarships',
  'assessment',
  'graduation',
  'faculty',
  'administrative',
  'internal',
  'other',
] as const;
export const effectiveStates = ['in_force', 'expired', 'upcoming'] as const;
export const libraryTextFields = [
  'number',
  'document_type',
  'issuer',
  'issued_on',
  'signed_on',
  'effective_on',
  'description',
] as const;

export type PublicationScope = (typeof publicationScopes)[number];
export type LibraryScope = PublicationScope | 'personal';
export type LibraryMetadata = Partial<
  Record<(typeof libraryTextFields)[number], string> & {
    title: string;
    category: (typeof libraryCategories)[number];
    effective_state: (typeof effectiveStates)[number];
    pages: number;
    keywords: string[];
  }
>;
export type LibraryPDF = { id: string; name: string; kind?: 'docx' };
export type LibrarySource = {
  id: string;
  name: string;
  scope: LibraryScope;
  status: 'ready' | 'processing' | 'failed';
  metadata: LibraryMetadata;
  can_edit_metadata?: boolean;
  retriever: string | null;
  pdfs: LibraryPDF[];
  word_files?: LibraryPDF[];
};
export type LibraryCatalog = {
  role: 'student' | 'staff' | 'admin';
  has_more: boolean;
  sources: LibrarySource[];
};
