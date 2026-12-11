import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import apiClient from '../api/client';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { LoadingState } from '../components/ui/loading-state';
import { Modal } from '../components/ui/modal';
import { Textarea } from '../components/ui/textarea';
import { downloadBlob } from '../utils/browserUtils';
import {
  LibraryMetadataFields,
  readLibraryMetadata,
} from './LibraryMetadataFields';
import type {
  LibraryMetadata,
  LibraryPDF,
  PublicationScope,
} from './libraryTypes';

const staffEndpoint = '/api/vinhgpt/library/proposals';
const reviewEndpoint = '/api/vinhgpt/admin/library/proposals';
const pageSize = 25;
const proposalStates = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'unpublished',
] as const;
type ProposalState = (typeof proposalStates)[number];
type Proposal = {
  source_id: string;
  name: string;
  scope: PublicationScope;
  status: ProposalState;
  author_note: string;
  review_note: string;
  submitted_at: string;
  pdfs?: LibraryPDF[];
  word_files?: LibraryPDF[];
  draft_metadata?: LibraryMetadata;
};

export function NewLibraryProposal({
  source,
  token,
  onClose,
  onSaved,
}: {
  source: { id: string; name: string };
  token: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFailed(false);
    const data = new FormData(event.currentTarget);
    try {
      const response: Response = await apiClient.post(
        `${staffEndpoint}/${source.id}`,
        {
          scope: data.get('scope'),
          note: data.get('note'),
        },
        token,
      );
      if (!response.ok) throw new Error('submission_failed');
      onSaved();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t('universityProposals.submit')}
    >
      <form
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
      >
        <p className="font-medium">{source.name}</p>
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.scope')}
          <select
            className="border-input bg-background h-10 rounded-lg border px-3"
            name="scope"
            defaultValue="staff_only"
          >
            <option value="staff_only">
              {t('universityLibrary.scopes.staff_only')}
            </option>
            <option value="public">
              {t('universityLibrary.scopes.public')}
            </option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityProposals.submitNote')}
          <Textarea name="note" maxLength={2000} rows={3} />
        </label>
        {failed && (
          <p role="alert" className="text-destructive">
            {t('universityProposals.saveFailed')}
          </p>
        )}
        <Button type="submit" disabled={busy} className="self-end">
          {t('universityProposals.send')}
        </Button>
      </form>
    </Modal>
  );
}

export default function UniversityProposalPanel({
  token,
  review = false,
  refresh = 0,
  onChanged,
}: {
  token: string | null;
  review?: boolean;
  refresh?: number;
  onChanged?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<Proposal[]>([]);
  const [status, setStatus] = useState(review ? 'pending' : '');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<{
    item: Proposal;
    action: 'approve' | 'reject';
  }>();
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const endpoint = review ? reviewEndpoint : staffEndpoint;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ offset: String(offset) });
    if (status) query.set('status', status);
    void apiClient
      .get(`${endpoint}?${query}`, token, {}, controller.signal)
      .then(async (response: Response) => {
        if (!response.ok) throw new Error('proposals_load_failed');
        const body: { proposals: Proposal[]; has_more: boolean } =
          await response.json();
        if (!controller.signal.aborted) {
          setItems(body.proposals);
          setHasMore(body.has_more);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('universityProposals.loadFailed');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [endpoint, offset, refresh, status, token, version]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  async function update(operation: () => Promise<Response>) {
    setBusy(true);
    setError('');
    try {
      const response = await operation();
      if (!response.ok) throw new Error('proposal_update_failed');
      setSelected(undefined);
      setVersion((value) => value + 1);
      onChanged?.();
    } catch {
      setError('universityProposals.saveFailed');
    } finally {
      setBusy(false);
    }
  }

  async function openOriginal(item: Proposal, file: LibraryPDF) {
    setBusy(true);
    setError('');
    try {
      const response: Response = await apiClient.get(
        `${reviewEndpoint}/${item.source_id}/${file.kind ?? 'pdf'}/${file.id}`,
        token,
      );
      if (!response.ok) throw new Error('review_pdf_failed');
      if (file.kind === 'docx') {
        downloadBlob(await response.blob(), file.name);
        return;
      }
      setPreview({
        name: file.name,
        url: URL.createObjectURL(await response.blob()),
      });
    } catch {
      setError('universityLibrary.pdfFailed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card variant="outline" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {t(
            review ? 'universityProposals.review' : 'universityProposals.mine',
          )}
        </h2>
        <label className="flex items-center gap-2 text-sm">
          {t('universityProposals.status')}
          <select
            className="border-input bg-background h-9 rounded-lg border px-3"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setOffset(0);
            }}
          >
            <option value="">{t('universityLibrary.all')}</option>
            {proposalStates.map((state) => (
              <option key={state} value={state}>
                {t(`universityProposals.states.${state}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && !selected && (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      )}
      {loading ? (
        <LoadingState />
      ) : (
        <>
          {items.length === 0 && !error && (
            <p>{t('universityProposals.empty')}</p>
          )}
          <ul className="divide-border divide-y">
            {items.map((item) => (
              <li key={item.source_id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.name}</span>
                  <Badge>
                    {t(`universityProposals.states.${item.status}`)}
                  </Badge>
                  <Badge variant="outline">
                    {t(`universityLibrary.scopes.${item.scope}`)}
                  </Badge>
                  <time
                    className="text-muted-foreground text-sm"
                    dateTime={item.submitted_at}
                  >
                    {new Intl.DateTimeFormat(i18n.resolvedLanguage, {
                      dateStyle: 'medium',
                    }).format(new Date(item.submitted_at))}
                  </time>
                </div>
                {item.author_note && (
                  <p className="text-sm wrap-break-word">{item.author_note}</p>
                )}
                {item.review_note && (
                  <p className="text-muted-foreground text-sm wrap-break-word">
                    {item.review_note}
                  </p>
                )}
                {item.status === 'pending' &&
                  (review ? (
                    <div className="flex flex-wrap gap-2">
                      {[...(item.pdfs ?? []), ...(item.word_files ?? [])].map(
                        (file) => (
                          <Button
                            key={file.id}
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void openOriginal(item, file)}
                          >
                            {t(
                              file.kind === 'docx'
                                ? 'components.artifact.download'
                                : 'universityLibrary.viewPDF',
                            )}{' '}
                            · {file.name}
                          </Button>
                        ),
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setSelected({ item, action: 'reject' })}
                      >
                        {t('universityProposals.reject')}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => setSelected({ item, action: 'approve' })}
                      >
                        {t('universityProposals.approve')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      className="self-start"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void update(() =>
                          apiClient.delete(
                            `${endpoint}/${item.source_id}`,
                            token,
                          ),
                        )
                      }
                    >
                      {t('universityProposals.withdraw')}
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
          {(offset > 0 || hasMore) && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={offset === 0}
                onClick={() => setOffset(offset - pageSize)}
              >
                {t('admin.university.previous')}
              </Button>
              <Button
                variant="outline"
                disabled={!hasMore}
                onClick={() => setOffset(offset + pageSize)}
              >
                {t('admin.university.next')}
              </Button>
            </div>
          )}
        </>
      )}
      {preview && (
        <Modal
          open
          onOpenChange={(open) => !open && setPreview(undefined)}
          size="lg"
          title={preview.name}
        >
          <iframe
            className="h-[65dvh] w-full rounded-lg border"
            title={preview.name}
            src={preview.url}
          />
        </Modal>
      )}
      {selected && (
        <Modal
          open
          onOpenChange={(open) => !open && !busy && setSelected(undefined)}
          title={t(`universityProposals.${selected.action}`)}
          size={selected.action === 'approve' ? 'lg' : undefined}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void update(() =>
                apiClient.put(
                  `${endpoint}/${selected.item.source_id}`,
                  {
                    action: selected.action,
                    note: data.get('note'),
                    ...(selected.action === 'approve' && {
                      metadata: readLibraryMetadata(data),
                    }),
                  },
                  token,
                ),
              );
            }}
          >
            <p>{selected.item.name}</p>
            {selected.action === 'approve' && (
              <>
                <p className="text-muted-foreground text-sm">
                  {t('universityLibrary.reviewDraft')}
                </p>
                <LibraryMetadataFields
                  draft={selected.item.draft_metadata ?? {}}
                />
              </>
            )}
            <label className="flex flex-col gap-1.5 text-sm">
              {t('universityProposals.reviewNote')}
              <Textarea name="note" maxLength={2000} rows={3} />
            </label>
            {error && (
              <p role="alert" className="text-destructive">
                {t(error)}
              </p>
            )}
            <Button type="submit" className="self-end" disabled={busy}>
              {t(`universityProposals.${selected.action}`)}
            </Button>
          </form>
        </Modal>
      )}
    </Card>
  );
}
