import { useEffect, useState } from 'react';

import apiClient from '../api/client';
import { Card } from '../components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

type ModelUsage = {
  model_id: string;
  provider: 'qwen' | 'gemini';
  calls: number;
  prompt_tokens: number;
  generated_tokens: number;
  recorded_outcomes: number;
  failed: number;
  fallback_calls: number;
  reported_calls: number;
  estimated_calls: number;
  unknown_token_calls: number;
  p50_ms: number | null;
  p95_ms: number | null;
  latency_samples: number;
  ttft_p50_ms: number | null;
  ttft_p95_ms: number | null;
};

export default function UniversityModelUsage({ token }: { token: string }) {
  const [usage, setUsage] = useState<{ days: number; models: ModelUsage[] }>();
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setUsage(undefined);
    apiClient
      .get('/api/vinhgpt/admin/llm/usage', token, {}, controller.signal)
      .then(async (response: Response) => {
        if (!response.ok) throw new Error('usage_unavailable');
        const data = await response.json();
        if (!controller.signal.aborted) setUsage(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [token]);
  const count = new Intl.NumberFormat();
  const time = (ms: number | null) =>
    ms === null ? '—' : `${count.format(ms)} ms`;

  return (
    <Card variant="outline" className="flex flex-col gap-3">
      <h2 className="font-semibold">
        AI usage {usage ? `· Last ${usage.days} days` : ''}
      </h2>
      {error ? (
        <p role="alert">Usage is unavailable.</p>
      ) : !usage ? (
        <p role="status">Loading usage…</p>
      ) : usage.models.length === 0 ? (
        <p>No model calls recorded in this period.</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead>Calls (fallback)</TableHead>
                <TableHead>Tokens in / out</TableHead>
                <TableHead>
                  Token counts reported / estimated / unknown
                </TableHead>
                <TableHead>Failed / measured</TableHead>
                <TableHead>Provider p50 / p95</TableHead>
                <TableHead>First token p50 / p95</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usage.models.map((model) => (
                <TableRow key={model.model_id}>
                  <TableCell>
                    {model.model_id}
                    <p className="text-muted-foreground">
                      {model.provider === 'gemini' ? 'Gemini' : 'Qwen / Ollama'}
                    </p>
                  </TableCell>
                  <TableCell>
                    {count.format(model.calls)} (
                    {count.format(model.fallback_calls)})
                  </TableCell>
                  <TableCell>
                    {count.format(model.prompt_tokens)} /{' '}
                    {count.format(model.generated_tokens)}
                  </TableCell>
                  <TableCell>
                    {[
                      model.reported_calls,
                      model.estimated_calls,
                      model.unknown_token_calls,
                    ]
                      .map((value) => count.format(value))
                      .join(' / ')}
                  </TableCell>
                  <TableCell>
                    {model.recorded_outcomes
                      ? `${count.format(model.failed)} / ${count.format(model.recorded_outcomes)}`
                      : '—'}
                  </TableCell>
                  <TableCell>
                    {time(model.p50_ms)} / {time(model.p95_ms)} (
                    {count.format(model.latency_samples)})
                  </TableCell>
                  <TableCell>
                    {time(model.ttft_p50_ms)} / {time(model.ttft_p95_ms)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-muted-foreground text-sm">
            Calls with unknown token provenance were recorded before provenance
            tracking.
          </p>
        </>
      )}
    </Card>
  );
}
