import { adminText } from './adminText';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';

import adminService from '../api/services/adminService';
import SkeletonLoader from '../components/SkeletonLoader';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group';
import { selectToken } from '../preferences/preferenceSlice';
import { LoadingState } from '@/components/ui/loading-state';
import StatCard from '@/components/StatCard';
import { Card } from '@/components/ui/card';
import { SectionHeader } from '@/components/ui/section-header';
import { EmptyState } from '../components/ui/empty-state';
import { LoadError, fmtMs, fmtNumber, fmtUsd, userName } from './AdminUI';
import { cn } from '@/lib/utils';
import { useChartPalette } from '../utils/chartUtils';
import UsageChart from './UsageChart';
import {
  GROUP_OPTIONS,
  buildUsageChart,
  cacheHitRate as computeCacheHitRate,
  type GroupBy,
  type Metric,
  type UsageBucket,
} from './usageChartData';
import UserUsageModal from './UserUsageModal';

type TopUser = {
  user_id: string;
  email?: string | null;
  tokens: number;
  cost: number;
};
type Latency = {
  samples: number;
  p50_ms: number | null;
  p95_ms: number | null;
  ttft_samples: number;
  ttft_p50_ms: number | null;
};

const RANGES = [7, 30, 90];

export default function Usage() {
  const token = useSelector(selectToken);
  // Re-read on every theme change; Chart.js can't read CSS variables.
  const palette = useChartPalette();
  const [days, setDays] = useState(30);
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [metric, setMetric] = useState<Metric>('tokens');
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [drilldown, setDrilldown] = useState<TopUser | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminService.getUsage(
        { days, bucket: 'day', group_by: groupBy },
        token,
      );
      setData(await res.json().catch(() => ({})));
    } catch {
      setData({});
    } finally {
      setLoading(false);
    }
  }, [token, days, groupBy]);

  useEffect(() => {
    load();
  }, [load]);

  const series: UsageBucket[] = data?.series ?? [];
  const topUsers: TopUser[] = data?.top_users ?? [];
  const latency: Latency | undefined = data?.latency;

  const chartData = useMemo(
    () => buildUsageChart(series, groupBy, metric, palette),
    [series, groupBy, metric, palette],
  );

  const cacheHitRate = useMemo(() => computeCacheHitRate(series), [series]);

  if (data === null && loading) return <LoadingState fill="block" />;
  if (data && !data.success)
    return (
      <LoadError message={adminText('failed_to_load_usage')} onRetry={load} />
    );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          size="sm"
          value={String(days)}
          onValueChange={(value) => value && setDays(Number(value))}
          aria-label={adminText('range')}
        >
          {RANGES.map((range) => (
            <ToggleGroupItem key={range} value={String(range)}>
              {adminText('days_short', { days: range })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select
          value={groupBy}
          onValueChange={(value) => setGroupBy(value as GroupBy)}
        >
          <SelectTrigger shape="pill" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GROUP_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {adminText(option.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          size="sm"
          value={metric}
          onValueChange={(value) => value && setMetric(value as Metric)}
          aria-label={adminText('metric')}
        >
          <ToggleGroupItem value="tokens">
            {adminText('tokens')}
          </ToggleGroupItem>
          <ToggleGroupItem value="cost">{adminText('cost')}</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard
          label={adminText('spend_period', { days })}
          value={fmtUsd(data?.total_cost)}
          sub={adminText('unpriced_model_cost')}
        />
        <StatCard
          label={adminText('token_period', { days })}
          value={fmtNumber(data?.total_tokens)}
        />
        <StatCard
          label={adminText('latency_p50_p95')}
          value={`${fmtMs(latency?.p50_ms)} / ${fmtMs(latency?.p95_ms)}`}
          sub={
            latency?.ttft_p50_ms !== null && latency?.ttft_p50_ms !== undefined
              ? adminText('first_token_latency', {
                  latency: fmtMs(latency.ttft_p50_ms),
                })
              : adminText('no_streamed_calls_measured')
          }
        />
        <StatCard
          label={adminText('prompt_cache_hits')}
          value={cacheHitRate === null ? '—' : `${cacheHitRate.toFixed(1)}%`}
          sub={
            cacheHitRate === null
              ? adminText('provider_reported_no_cache_data')
              : adminText('of_prompt_tokens_on_calls_that')
          }
        />
      </div>

      <Card
        variant="subtle"
        padding="lg"
        className="mt-4 h-[345px] w-full overflow-hidden"
      >
        <div className="flex flex-row items-center justify-between gap-3">
          <SectionHeader
            as="h3"
            size="xs"
            title={
              metric === 'cost' ? adminText('spend') : adminText('token_usage')
            }
          />
          <div
            id="admin-usage-legend"
            className="flex flex-row items-center justify-end"
          ></div>
        </div>
        <div className="relative h-[260px] w-full">
          {loading ? (
            <SkeletonLoader count={1} component={'analysis'} />
          ) : series.length === 0 ? (
            <p className="text-muted-foreground mt-8 text-sm">
              {adminText('no_usage_in_this_period')}
            </p>
          ) : (
            <UsageChart
              data={chartData}
              legendID="admin-usage-legend"
              currency={metric === 'cost'}
              gridColor={palette.border}
              tickColor={palette.mutedForeground}
            />
          )}
        </div>
      </Card>

      <Card
        variant="subtle"
        padding="lg"
        className="mt-4 w-full overflow-hidden"
      >
        <SectionHeader as="h3" size="xs" title={adminText('top_users')} />
        {topUsers.length === 0 ? (
          <EmptyState
            size="sm"
            illustration="none"
            title={adminText('no_usage')}
          />
        ) : (
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeader>{adminText('user')}</TableHeader>
                  <TableHeader align="right">{adminText('tokens')}</TableHeader>
                  <TableHeader align="right">{adminText('cost')}</TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {topUsers.map((user) => (
                  <TableRow key={user.user_id}>
                    <TableCell className="wrap-anywhere">
                      <Button
                        type="button"
                        variant="link"
                        size="inline"
                        /* eslint-disable shadcn/no-restyle -- the name wraps
                           like the cell's text; an id alone keeps the 12px
                           mono type. */
                        className={cn(
                          'text-left font-normal whitespace-normal',
                          !user.email?.trim() && 'font-mono text-xs',
                        )}
                        /* eslint-enable shadcn/no-restyle */
                        onClick={() => setDrilldown(user)}
                      >
                        {userName(user.user_id, user.email)}
                      </Button>
                      {user.email?.trim() ? (
                        <span className="text-muted-foreground block font-mono text-xs">
                          {user.user_id}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell
                      align="right"
                      className="whitespace-nowrap tabular-nums"
                    >
                      {fmtNumber(user.tokens)}
                    </TableCell>
                    <TableCell
                      align="right"
                      className="whitespace-nowrap tabular-nums"
                    >
                      {fmtUsd(user.cost)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>

      <UserUsageModal
        userId={drilldown?.user_id ?? null}
        email={drilldown?.email}
        onClose={() => setDrilldown(null)}
      />
    </div>
  );
}
