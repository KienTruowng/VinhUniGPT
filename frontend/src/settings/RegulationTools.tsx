import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SidePanel } from '@/components/ui/side-panel';
import CitationReader from '@/conversation/CitationReader';

import type { LibrarySource } from './libraryTypes';

type Evidence = { source_id: string; chunk_key: string; text: string };
type Provision = {
  article: string;
  clause: string;
  point: string;
  heading?: string;
  evidence: Evidence[];
};
type DocumentResult = {
  source_id: string;
  applicability: string;
  total_provisions: number;
  catalog: { effective_on?: string; issued_on?: string; expires_on?: string };
  provisions: Provision[];
  references: { number: string; relation: string; evidence: Evidence }[];
};
type ReviewDecision = 'proposed' | 'verified' | 'rejected';
type GraphEdge = {
  id: string;
  from: string;
  to: string;
  relation: string;
  status: ReviewDecision;
  review_revision: number;
  evidence: Evidence;
};
type Results = {
  documents?: DocumentResult[];
  comparisons?: {
    left: string;
    right: string;
    total: number;
    changes: {
      status: string;
      numeric_change: boolean;
      before?: Provision;
      after?: Provision;
    }[];
  }[];
  nodes?: {
    source_id: string;
    index_text_sha256: string;
    applicability: string;
  }[];
  edges?: GraphEdge[];
  answer?: string;
  citations?: Evidence[];
};
type Operation = 'outline' | 'compare' | 'graph' | 'answer';
const operations: Operation[] = ['outline', 'compare', 'graph', 'answer'];
const pageSize = 12;

export default function RegulationTools({
  selected,
  token,
  canReview = false,
}: {
  selected: LibrarySource[];
  token: string | null;
  canReview?: boolean;
}) {
  const { t } = useTranslation();
  const label = (key: string) => t(`regulationTools.${key}`);
  const [operation, setOperation] = useState<Operation>();
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Results>();
  const [question, setQuestion] = useState('');
  const [date, setDate] = useState('');
  const [cohort, setCohort] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [cite, setCite] = useState<Evidence>();
  const request = useRef<AbortController | null>(null);
  const idKey = selected.map((source) => source.id).join(',');
  useEffect(() => {
    setResult(undefined);
    setOperation(undefined);
    setError('');
    setPending(false);
    setCite(undefined);
    return () => request.current?.abort();
  }, [idKey, token]);
  const name = (source: string) =>
    selected.find((item) => item.id === source)?.name ?? source;
  const link = (ref: Evidence, index: number) => (
    <Button
      key={`${ref.chunk_key}-${index}`}
      type="button"
      size="sm"
      variant="link"
      onClick={() => setCite(ref)}
    >
      {label('citation')} {index + 1}
    </Button>
  );
  const provision = (item?: Provision) =>
    item ? (
      <div className="space-y-1">
        <p className="font-medium">
          {item.heading ??
            [label('article') + ' ' + item.article, item.clause, item.point]
              .filter(Boolean)
              .join(' · ')}
        </p>
        {item.evidence.map((ref, index) => (
          <div key={`${ref.chunk_key}-${index}`}>
            <p className="line-clamp-3 text-sm whitespace-pre-line">
              {ref.text}
            </p>
            {link(ref, index)}
          </div>
        ))}
      </div>
    ) : (
      <span>—</span>
    );

  async function run(
    action: Operation,
    offset = 0,
    review?: { edge: GraphEdge; decision: ReviewDecision },
  ) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    setOperation(action);
    setPage(offset);
    if (!review) setResult(undefined);
    try {
      const response = await apiClient.post(
        '/api/vinhgpt/regulations/analyze',
        {
          operation: review ? 'graph_review' : action,
          source_ids: selected.map((source) => source.id),
          offset,
          limit: pageSize,
          date: date || undefined,
          cohort: cohort ? Number(cohort) : undefined,
          question: question || undefined,
          ...(review && {
            edge_id: review.edge.id,
            review_revision: review.edge.review_revision,
            decision: review.decision,
          }),
        },
        token,
        {},
        controller.signal,
      );
      if (response.status === 409 && review && !controller.signal.aborted) {
        setError('review_conflict');
        return;
      }
      if (!response.ok) throw new Error('regulation_unavailable');
      const body: Results = await response.json();
      if (!controller.signal.aborted) setResult(body);
    } catch {
      if (!controller.signal.aborted) setError('error');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  if (selected.length === 0) return null;
  const total = Math.max(
    0,
    ...(result?.documents ?? []).map((item) => item.total_provisions),
    ...(result?.comparisons ?? []).map((item) => item.total),
  );
  return (
    <Card>
      <h2 className="text-lg font-semibold">{label('title')}</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">
          {label('date')}
          <Input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm">
          {label('cohort')}
          <Input
            type="number"
            min="2000"
            max="2100"
            value={cohort}
            onChange={(event) => setCohort(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm">
          {label('question')}
          <Input
            maxLength={500}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {operations.map((action) => (
          <Button
            key={action}
            type="button"
            variant="outline"
            disabled={
              selected.length > 4 ||
              (action === 'compare' && selected.length < 2) ||
              (action === 'answer' && question.trim().length < 3)
            }
            onClick={() => void run(action)}
          >
            {label(action)}
          </Button>
        ))}
      </div>
      {selected.length > 4 && <p role="status">{label('limit')}</p>}
      {pending && <p role="status">{label('loading')}</p>}
      {error && <p role="alert">{label(error)}</p>}
      {result?.documents?.map((document) => (
        <section key={document.source_id} className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">{name(document.source_id)}</h3>
          <p className="text-sm">
            {label(document.applicability)} · {label('issued')}{' '}
            {document.catalog.issued_on ?? '—'} · {label('effective')}{' '}
            {document.catalog.effective_on ?? '—'}
          </p>
          {document.provisions.map((item, index) => (
            <div key={index}>{provision(item)}</div>
          ))}
        </section>
      ))}
      {result?.comparisons?.map((comparison) => (
        <section
          key={comparison.left + comparison.right}
          className="space-y-2 border-t pt-3"
        >
          <h3 className="font-semibold">
            {name(comparison.left)} / {name(comparison.right)}
          </h3>
          <p>
            {label('differences')} · {comparison.total}
          </p>
          {comparison.changes.map((change, index) => (
            <div key={index} className="space-y-2 rounded-md border p-3">
              <p>
                {label(change.status)}
                {change.numeric_change ? ` · ${label('numeric')}` : ''}
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {provision(change.before)}
                {provision(change.after)}
              </div>
            </div>
          ))}
        </section>
      ))}
      {result?.edges && (
        <section className="space-y-2">
          <ul className="space-y-1">
            {result.nodes?.map((node) => (
              <li key={node.source_id} className="text-sm">
                <strong>{name(node.source_id)}</strong> ·{' '}
                {label(node.applicability)} ·{' '}
                <span title={node.index_text_sha256}>
                  {node.index_text_sha256.slice(0, 12)}
                </span>
              </li>
            ))}
          </ul>
          {result.edges.length === 0 && <p>{label('no_edges')}</p>}
          {result.edges.map((edge) => (
            <div key={edge.id} className="space-y-1 rounded-md border p-3">
              <p>
                {name(edge.from)} → {name(edge.to)} · {label(edge.relation)} ·{' '}
                {label(edge.status)} {link(edge.evidence, 0)}
              </p>
              {canReview && (
                <div className="flex flex-wrap gap-2">
                  {(['verified', 'rejected', 'proposed'] as const).map(
                    (decision) => (
                      <Button
                        key={decision}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                          pending ||
                          error === 'review_conflict' ||
                          edge.status === decision
                        }
                        onClick={() => void run('graph', 0, { edge, decision })}
                      >
                        {label(`review_${decision}`)}
                      </Button>
                    ),
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {result?.answer && (
        <section>
          <p className="whitespace-pre-line">{result.answer}</p>
          {result.citations?.map(link)}
        </section>
      )}
      {operation && total > pageSize && (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!page}
            onClick={() => void run(operation, Math.max(0, page - pageSize))}
          >
            {t('admin.university.previous')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={page + pageSize >= total}
            onClick={() => void run(operation, page + pageSize)}
          >
            {t('admin.university.next')}
          </Button>
        </div>
      )}
      {cite && (
        <SidePanel
          open
          onOpenChange={(open) => {
            if (!open) setCite(undefined);
          }}
        >
          <CitationReader
            source={{ ...cite, title: name(cite.source_id) }}
            number={1}
            onBack={() => setCite(undefined)}
          />
        </SidePanel>
      )}
    </Card>
  );
}
