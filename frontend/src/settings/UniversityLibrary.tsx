import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';

import apiClient from '../api/client';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Checkbox } from '../components/ui/checkbox';
import { Input } from '../components/ui/input';
import { LoadingState } from '../components/ui/loading-state';
import { Modal } from '../components/ui/modal';
import { resetConversation } from '../conversation/conversationSlice';
import {
  selectToken,
  selectUniversityRole,
  setSelectedAgent,
  setSelectedDocs,
  setSelectedFolders,
} from '../preferences/preferenceSlice';
import { downloadBlob } from '../utils/browserUtils';
import UniversityProposalPanel, {
  NewLibraryProposal,
} from './UniversityProposalPanel';
import LibraryDraftDialog from './LibraryDraftDialog';
import RegulationTools from './RegulationTools';
import {
  PERSONAL_WORKSPACE,
  WORKSPACE_HEADER,
} from '../workspace/requestWorkspace';
import {
  selectWorkspaceId,
  switchWorkspace,
} from '../workspace/workspaceSlice';
import {
  type LibraryCatalog,
  type LibraryPDF,
  type LibrarySource,
  libraryCategories,
  libraryPath,
  libraryTextFields,
} from './libraryTypes';

const pageSize = 20;

export default function UniversityLibrary() {
  const { t } = useTranslation();
  const token = useSelector(selectToken);
  const universityRole = useSelector(selectUniversityRole);
  const workspace = useSelector(selectWorkspaceId);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<LibraryCatalog>();
  const [filters, setFilters] = useState({
    q: '',
    category: '',
    document_type: '',
    scope: '',
    status: '',
  });
  const [selected, setSelected] = useState<LibrarySource[]>([]);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [proposal, setProposal] = useState<LibrarySource>();
  const [editing, setEditing] = useState<LibrarySource>();
  const [proposalRevision, setProposalRevision] = useState(0);

  useEffect(() => {
    setSelected([]);
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(pageSize * page),
    });
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    setLoading(true);
    setLoadFailed(false);
    void apiClient
      .get(`${libraryPath}?${params}`, token, {}, controller.signal)
      .then(async (response: Response) => {
        if (!response.ok) throw new Error('library_request_failed');
        const body: LibraryCatalog = await response.json();
        if (!controller.signal.aborted) setCatalog(body);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, page, revision, token]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  async function openPDF(
    source: LibrarySource,
    pdf: LibraryPDF,
    download: boolean,
  ) {
    setPdfBusy(true);
    setPdfError(false);
    try {
      const response: Response = await apiClient.get(
        `${libraryPath}/${source.id}/${pdf.kind ?? 'pdf'}/${pdf.id}${download ? '?download=1' : ''}`,
        token,
        { [WORKSPACE_HEADER]: PERSONAL_WORKSPACE },
      );
      if (!response.ok) throw new Error('pdf_request_failed');
      const blob = await response.blob();
      if (download) downloadBlob(blob, pdf.name);
      else setPreview({ name: pdf.name, url: URL.createObjectURL(blob) });
    } catch {
      setPdfError(true);
    } finally {
      setPdfBusy(false);
    }
  }

  function startChat(sources: LibrarySource[]) {
    if (workspace !== PERSONAL_WORKSPACE) {
      dispatch(switchWorkspace(PERSONAL_WORKSPACE, { reason: 'link' }));
    }
    dispatch(resetConversation());
    dispatch(setSelectedAgent(null));
    dispatch(setSelectedFolders([]));
    dispatch(
      setSelectedDocs(
        sources.map((source) => ({
          id: source.id,
          name: source.name,
          retriever: source.retriever ?? undefined,
          campusCatalogSelection: true,
          date: '',
          model: '',
        })),
      ),
    );
    navigate('/c/new');
  }

  return (
    <div className="flex flex-col gap-5">
      <form
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setFilters({
            q: String(data.get('q')),
            category: String(data.get('category')),
            document_type: String(data.get('document_type')).trim(),
            scope: String(data.get('scope')),
            status: String(data.get('status')),
          });
          setPage(0);
        }}
      >
        <Input
          name="q"
          type="search"
          label={t('universityLibrary.search')}
          maxLength={150}
        />
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.scope')}
          <select
            name="scope"
            className="border-input bg-background h-10 rounded-lg border px-3"
          >
            <option value="">{t('universityLibrary.all')}</option>
            <option value="public">
              {t('universityLibrary.scopes.public')}
            </option>
            {catalog?.role !== 'student' && (
              <>
                <option value="staff_only">
                  {t('universityLibrary.scopes.staff_only')}
                </option>
                <option value="personal">
                  {t('universityLibrary.scopes.personal')}
                </option>
              </>
            )}
            {catalog?.role === 'admin' && (
              <option value="admin_only">
                {t('universityLibrary.scopes.admin_only')}
              </option>
            )}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.fields.category')}
          <select
            name="category"
            className="border-input bg-background h-10 rounded-lg border px-3"
          >
            <option value="">{t('universityLibrary.all')}</option>
            {libraryCategories.map((value) => (
              <option key={value} value={value}>
                {t(`universityLibrary.categories.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <Input
          name="document_type"
          label={t('universityLibrary.fields.document_type')}
          maxLength={100}
        />
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.processingFilter')}
          <select
            name="status"
            className="border-input bg-background h-10 rounded-lg border px-3"
          >
            <option value="">{t('universityLibrary.all')}</option>
            {(['ready', 'processing', 'failed'] as const).map((status) => (
              <option key={status} value={status}>
                {t(`admin.university.state.${status}`)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={loading}>
          {t('admin.university.search')}
        </Button>
      </form>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => startChat(selected)}>
            {t('universityLibrary.askSelected', { count: selected.length })}
          </Button>
          <Button variant="outline" onClick={() => setSelected([])}>
            {t('universityLibrary.clearSelection')}
          </Button>
        </div>
      )}
      <RegulationTools
        selected={selected}
        token={token}
        canReview={universityRole === 'admin'}
      />
      {loadFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          {t('universityLibrary.loadFailed')}
          <Button
            variant="outline"
            onClick={() => setRevision((value) => value + 1)}
          >
            {t('admin.university.retry')}
          </Button>
        </div>
      )}
      {pdfError && <p role="alert">{t('universityLibrary.pdfFailed')}</p>}
      {loading ? (
        <LoadingState />
      ) : (
        !loadFailed && (
          <>
            {catalog?.sources.length === 0 && (
              <p>{t('universityLibrary.empty')}</p>
            )}
            {catalog?.sources.map((source) => (
              <Card
                key={source.id}
                variant="outline"
                className="flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold break-words">{source.name}</h2>
                  <Badge>{t(`universityLibrary.scopes.${source.scope}`)}</Badge>
                  <Badge variant="outline">
                    {t(`admin.university.state.${source.status}`)}
                  </Badge>
                </div>
                <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                  {libraryTextFields
                    .filter(
                      (key) =>
                        source.metadata[key] ||
                        [
                          'number',
                          'issued_on',
                          'signed_on',
                          'effective_on',
                        ].includes(key),
                    )
                    .map((key) => (
                      <div
                        key={key}
                        className="flex flex-wrap gap-x-2 break-words"
                      >
                        <dt className="text-muted-foreground">
                          {t(`universityLibrary.fields.${key}`)}
                        </dt>
                        <dd>
                          {source.metadata[key] ||
                            t('universityLibrary.unknownMetadata')}
                        </dd>
                      </div>
                    ))}
                  {(
                    [
                      'category',
                      'effective_state',
                      'pages',
                      'keywords',
                    ] as const
                  )
                    .filter((key) => source.metadata[key])
                    .map((key) => (
                      <div
                        key={key}
                        className="flex flex-wrap gap-x-2 break-words"
                      >
                        <dt className="text-muted-foreground">
                          {t(`universityLibrary.fields.${key}`)}
                        </dt>
                        <dd>
                          {key === 'category'
                            ? t(
                                `universityLibrary.categories.${source.metadata.category}`,
                              )
                            : key === 'effective_state'
                              ? t(
                                  `universityLibrary.effectiveStates.${source.metadata.effective_state}`,
                                )
                              : key === 'keywords'
                                ? source.metadata.keywords?.join(', ')
                                : source.metadata.pages}
                        </dd>
                      </div>
                    ))}
                </dl>
                {source.can_edit_metadata && (
                  <Button
                    className="self-start"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditing(source)}
                  >
                    {t('universityLibrary.editDraft')}
                  </Button>
                )}
                {[...source.pdfs, ...(source.word_files ?? [])].map((pdf) => (
                  <div
                    key={pdf.id}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span className="min-w-0 flex-1 text-sm wrap-anywhere">
                      {pdf.name}
                    </span>
                    {pdf.kind !== 'docx' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pdfBusy}
                        onClick={() => void openPDF(source, pdf, false)}
                      >
                        {t('universityLibrary.viewPDF')}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pdfBusy}
                      onClick={() => void openPDF(source, pdf, true)}
                    >
                      {t(
                        pdf.kind === 'docx'
                          ? 'components.artifact.download'
                          : 'universityLibrary.downloadPDF',
                      )}
                    </Button>
                  </div>
                ))}
                {source.status === 'ready' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex min-h-9 items-center gap-2 text-sm">
                      <Checkbox
                        checked={selected.some((item) => item.id === source.id)}
                        aria-label={t('universityLibrary.selectSource', {
                          name: source.name,
                        })}
                        onCheckedChange={(checked) =>
                          setSelected((current) => {
                            const otherSources = current.filter(
                              (item) => item.id !== source.id,
                            );
                            return checked === true
                              ? [...otherSources, source]
                              : otherSources;
                          })
                        }
                      />
                      {t('universityLibrary.selectForChat')}
                    </label>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => startChat([source])}
                    >
                      {t('universityLibrary.ask')}
                    </Button>
                    {catalog.role === 'staff' &&
                      source.scope === 'personal' &&
                      (source.pdfs.length > 0 ||
                        Boolean(source.word_files?.length)) && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setProposal(source)}
                        >
                          {t('universityProposals.submit')}
                        </Button>
                      )}
                  </div>
                )}
              </Card>
            ))}
            {(page > 0 || catalog?.has_more) && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  {t('admin.university.previous')}
                </Button>
                <Button
                  variant="outline"
                  disabled={!catalog?.has_more}
                  onClick={() => setPage(page + 1)}
                >
                  {t('admin.university.next')}
                </Button>
              </div>
            )}
          </>
        )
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
      {catalog?.role === 'staff' && (
        <UniversityProposalPanel
          token={token}
          refresh={proposalRevision}
          onChanged={() => setRevision((value) => value + 1)}
        />
      )}
      {proposal && (
        <NewLibraryProposal
          source={proposal}
          token={token}
          onClose={() => setProposal(undefined)}
          onSaved={() => {
            setProposal(undefined);
            setProposalRevision((value) => value + 1);
            setRevision((value) => value + 1);
          }}
        />
      )}
      {editing && (
        <LibraryDraftDialog
          source={editing}
          token={token}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            setRevision((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
