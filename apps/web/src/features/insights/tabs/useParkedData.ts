import React from 'react';
import { useQueries } from '@tanstack/react-query';
import { api, queryKeys, useAuthReady, usePhantomDrainPeriods } from '@panda/hooks';
import type { ParkedEnergySample, PhantomDrainPeriod } from '@panda/types';
import type { InsightsData } from '../InsightsContext';
import { addDays, dayRange } from '../insightsModel';
import { buildParkedDaySummaries } from '../parkedDiagnostics';
import { averagePricePerKwh, buildParkedLoss } from '../parkedLossModel';

/** Parked periods shorter than this are left out. */
const MIN_PARK_HOURS = 3;

/** One request per park, so the page asks for the parks that lost the most first and stops here. */
const MAX_REPORTS = 40;
const MINUTE_MS = 60_000;

/** Rivian's energy report of each park. The API returns the latest report of a time range, so each park needs its own. */
function useParkedReports(vehicleId: string, periods: readonly PhantomDrainPeriod[]) {
  const authReady = useAuthReady();
  const targets = React.useMemo(() => periods
    .filter(p => p.period_start && p.period_end && (p.soc_lost_pct ?? 0) > 0)
    .sort((a, b) => (b.soc_lost_pct ?? 0) - (a.soc_lost_pct ?? 0))
    .slice(0, MAX_REPORTS)
    .map(p => ({
      key: p.period_start!,
      from: new Date(Date.parse(p.period_start!) - 10 * MINUTE_MS).toISOString(),
      to: new Date(Date.parse(p.period_end!) + 15 * MINUTE_MS).toISOString(),
    })), [periods]);
  return useQueries({
    queries: targets.map(({ from, to }) => ({
      queryKey: queryKeys.vehicles.parkedEnergy(vehicleId, from, to),
      queryFn: () => api.getParkedEnergy(vehicleId, from, to),
      enabled: authReady,
      staleTime: 60 * MINUTE_MS,
      refetchOnWindowFocus: false,
    })),
    combine: results => ({
      loading: results.some(result => result.isLoading),
      reports: new Map<string, readonly ParkedEnergySample[]>(results.flatMap((result, index) => {
        const target = targets[index];
        return result.data && target ? [[target.key, result.data.samples] as const] : [];
      })),
    }),
  });
}

/** Parked periods of the last 30 days, with the summary of what was lost. `withWhy` also reads where the energy went. */
export function useParkedData(data: InsightsData, usableKwh: number | null, withWhy = false) {
  const { charges, first, today, vehicleId, timezone } = data;
  const from30 = addDays(today, -29) > first ? addDays(today, -29) : first;
  const span = React.useMemo(() => ({
    fromIso: new Date(new Date(`${from30}T00:00:00Z`).getTime() - 864e5).toISOString(),
    toIso: new Date().toISOString(),
  }), [from30]);
  const parks = usePhantomDrainPeriods(vehicleId, span.fromIso, span.toIso, 250, MIN_PARK_HOURS);
  const days30 = React.useMemo(() => dayRange(from30, today), [from30, today]);
  const summaries = React.useMemo(() => {
    const all = buildParkedDaySummaries(parks.data?.periods ?? [], timezone);
    // The query starts one day early to cover every time zone; that extra day is not part of the 30.
    return new Map([...all].filter(([day]) => day >= from30));
  }, [from30, parks.data?.periods, timezone]);
  const periods = React.useMemo(() => (withWhy ? [...summaries.values()].flatMap(day => day.periods) : []), [summaries, withWhy]);
  const { reports, loading: whyLoading } = useParkedReports(vehicleId, periods);
  const loss = React.useMemo(
    () => buildParkedLoss(summaries, { pricePerKwh: averagePricePerKwh(charges), usableKwh, reports }),
    [charges, reports, summaries, usableKwh],
  );
  return { span, days30, summaries, loss, whyLoading, loading: parks.isLoading, failed: parks.isError };
}
