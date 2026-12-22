import React from 'react';
import { useIdleDrainEvents, useParkedEnergy, usePhantomDrainPeriods, useStateTimeline } from '@panda/hooks';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { Card, Chart, CountUp, DataTable, Legend, LineChart, RangeBars, tip } from '../chartKit';
import { Kpi, Spec } from '../controls';
import type { InsightsData } from '../InsightsContext';
import { batteryHealthSummary, coldCapacityNote, usableCapacityNow } from '../../../lib/batteryHealth';
import {
  addDays, batteryBand, buildCapacityTrend, dayRange, monthDay, n0, n1, sum, weekdayMonthDay, type CapacityDay,
} from '../insightsModel';
import {
  buildParkedDaySummaries,
  buildParkedOnlyTimeline,
  diagnoseParkedDay,
  formatServiceReport,
  formatTempReading,
  inferParkedLocation,
  pickDefaultParkedDay,
} from '../parkedDiagnostics';
import { selectDayParkedEnergy } from '../parkedWaveModel';
import { ParkedDrainWave } from './ParkedDrainWave';

/** Parked periods shorter than this are left out. */
const MIN_PARK_HOURS = 3;
const SEVEN_DAYS_MS = 168 * 3_600_000;

export function BatteryTab({ data, capacity }: { data: InsightsData; capacity: CapacityDay[] }) {
  const { charges, trips, first, today, status, vehicleId, timezone } = data;
  const from30 = addDays(today, -29) > first ? addDays(today, -29) : first;
  const span = React.useMemo(() => ({
    fromIso: new Date(new Date(`${from30}T00:00:00Z`).getTime() - 864e5).toISOString(),
    toIso: new Date().toISOString(),
  }), [from30]);

  const parks = usePhantomDrainPeriods(vehicleId, span.fromIso, span.toIso, 250, MIN_PARK_HOURS);
  const spanEnergy = useParkedEnergy(vehicleId, span.fromIso, span.toIso);
  const days = dayRange(first, today);
  const band = batteryBand(days, trips, charges);
  const limit = status?.battery_limit ?? null;
  const kwh = sum(charges, c => c.kwh);

  const capNow = usableCapacityNow(capacity);
  const cap0 = capacity[0]?.kwh ?? null;
  const capValues = capacity.map(c => c.kwh);
  const cmin = capValues.length ? Math.min(...capValues) : 0;
  const cmax = capValues.length ? Math.max(...capValues) : 0;
  const healthSummary = batteryHealthSummary(capacity);
  const health = healthSummary?.healthPct ?? null;
  const coldCap = coldCapacityNote(capacity);
  const lost = healthSummary?.lossKwh ?? 0;
  const lostPct = healthSummary?.lossPct ?? 0;
  const level = status?.battery_level ?? null;
  const range = status?.range_miles ?? null;
  const full = level && range != null && level > 0 ? range / (level / 100) : null;

  const summaries = React.useMemo(
    () => buildParkedDaySummaries(parks.data?.periods ?? [], timezone),
    [parks.data?.periods, timezone],
  );
  const days30 = dayRange(from30, today);
  const defaultDay = React.useMemo(() => pickDefaultParkedDay(days30, summaries), [days30, summaries]);
  const [pickedDay, setPickedDay] = React.useState<string | null>(null);
  const [copiedDay, setCopiedDay] = React.useState<string | null>(null);
  const activeDay = pickedDay && summaries.has(pickedDay) ? pickedDay : defaultDay;
  const selectedSummary = activeDay ? summaries.get(activeDay) ?? null : null;

  const dayBounds = React.useMemo(() => {
    if (!selectedSummary?.periods.length) return null;
    const primaryStart = selectedSummary.primaryPeriodStart ? Date.parse(selectedSummary.primaryPeriodStart) : NaN;
    const primaryEnd = selectedSummary.primaryPeriodEnd ? Date.parse(selectedSummary.primaryPeriodEnd) : NaN;
    const starts = selectedSummary.periods.map(p => Date.parse(p.period_start!)).filter(Number.isFinite);
    const ends = selectedSummary.periods.map(p => (p.period_end ? Date.parse(p.period_end) : Date.now())).filter(Number.isFinite);
    if (!starts.length || !ends.length) return null;
    const minStart = Number.isFinite(primaryStart) ? primaryStart : Math.min(...starts);
    const maxEnd = Number.isFinite(primaryEnd) ? primaryEnd : Math.max(...ends);
    const eventStart = Math.max(minStart, maxEnd - SEVEN_DAYS_MS);
    return {
      timelineFromIso: new Date(Math.min(...starts) - 48 * 3_600_000).toISOString(),
      timelineToIso: new Date(Math.max(...ends)).toISOString(),
      eventsFromIso: new Date(eventStart).toISOString(),
      eventsToIso: new Date(maxEnd).toISOString(),
      energyFromIso: new Date(minStart - 10 * 60_000).toISOString(),
      energyToIso: new Date(maxEnd + 15 * 60_000).toISOString(),
      minStart,
      maxEnd,
    };
  }, [selectedSummary]);

  const timelineQuery = useStateTimeline(
    dayBounds ? vehicleId : null,
    dayBounds?.timelineFromIso ?? null,
    dayBounds?.timelineToIso ?? null,
    500,
  );
  const eventsQuery = useIdleDrainEvents(
    dayBounds ? vehicleId : null,
    dayBounds?.eventsFromIso ?? null,
    dayBounds?.eventsToIso ?? null,
  );
  const dayEnergyQuery = useParkedEnergy(
    dayBounds ? vehicleId : null,
    dayBounds?.energyFromIso ?? span.fromIso,
    dayBounds?.energyToIso ?? span.toIso,
  );

  const fahrenheit = getUnitPreferences().temperature_unit !== 'celsius';
  const parkedTimeline = React.useMemo(
    () => (selectedSummary
      ? buildParkedOnlyTimeline(selectedSummary, timelineQuery.data?.periods ?? [])
      : null),
    [selectedSummary, timelineQuery.data?.periods],
  );
  const dayEvents = React.useMemo(() => {
    if (!selectedSummary || !dayBounds) return [];
    return (eventsQuery.data?.events ?? []).filter(ev => {
      const start = Date.parse(ev.started_at);
      const end = Date.parse(ev.ended_at);
      return Number.isFinite(start) && Number.isFinite(end) && end >= dayBounds.minStart && start <= dayBounds.maxEnd;
    });
  }, [dayBounds, eventsQuery.data?.events, selectedSummary]);

  const locationCategory = React.useMemo(
    () => inferParkedLocation(selectedSummary?.periods[0]?.period_start, trips),
    [selectedSummary, trips],
  );
  const causes = React.useMemo(
    () => (selectedSummary
      ? diagnoseParkedDay(selectedSummary, parkedTimeline, dayEvents, locationCategory, fahrenheit)
      : []),
    [dayEvents, fahrenheit, locationCategory, parkedTimeline, selectedSummary],
  );

  const dayEnergy = React.useMemo(() => {
    const scoped = dayEnergyQuery.data?.samples ?? [];
    const pool = scoped.length ? scoped : (spanEnergy.data?.samples ?? []);
    return selectDayParkedEnergy(pool, dayBounds?.minStart ?? null, dayBounds?.maxEnd ?? null);
  }, [dayBounds?.maxEnd, dayBounds?.minStart, dayEnergyQuery.data?.samples, spanEnergy.data?.samples]);

  const handleCopyReport = React.useCallback(async () => {
    if (!selectedSummary) return;
    const text = formatServiceReport(selectedSummary, parkedTimeline, dayEvents, causes, {
      fahrenheit,
      formatTime: formatAppTime,
      locationCategory,
    });
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedDay(selectedSummary.day);
      window.setTimeout(() => {
        setCopiedDay(prev => (prev === selectedSummary.day ? null : prev));
      }, 2000);
    } catch {
      // Clipboard write may be blocked outside secure contexts.
    }
  }, [causes, dayEvents, fahrenheit, locationCategory, parkedTimeline, selectedSummary]);

  const capacityTrend = React.useMemo(
    () => buildCapacityTrend(capacity, trips),
    [capacity, trips],
  );
  const coldThresholdLabel = fahrenheit ? '< 41°F' : '< 5°C';
  const hotThresholdLabel = fahrenheit ? '> 86°F' : '> 30°C';

  return (
    <>
      <section className="ri-card ri-pad ri-rise ri-wide" aria-label="Battery health">
        <Kpi label="Battery health" aside={health == null || !healthSummary ? 'Not reported' : healthSummary.warmWindowed ? (
          <>{lost > 0.05 ? `${n1(lost)} kWh below baseline` : 'Same as baseline'}<br />
            {lost > 0.05 ? `${n1(lostPct)}% estimated wear` : 'No measurable wear'}</>
        ) : (
          <>{lost > 0.05 ? `${n1(lost)} kWh below` : 'Same as'} the first day<br />
            {lost > 0.05 && cap0 ? `${n1(lostPct)}% degradation` : 'No degradation'}</>
        )}>
          {health == null ? <span className="ri-muted">–</span> : <><CountUp value={health} decimals={1} /><small>%</small></>}
        </Kpi>
        {health != null && <div className="ri-hbar" role="presentation"><div className="ri-hbar-fill" style={{ width: `${Math.min(100, health)}%` }} /></div>}
        <Spec className="ri-spec-in" items={[
          { label: 'Usable capacity now', value: capNow != null ? `${n1(capNow)} kWh` : 'Not reported', note: coldCap ? 'Cold pack today (temporary)' : undefined },
          { label: 'On the first day', value: cap0 != null ? `${n1(cap0)} kWh` : 'Not reported' },
          { label: 'Range at 100%', value: full != null ? `${n0(full)} mi` : 'Not reported', note: full != null ? `car estimate, from ${n0(range!)} mi at ${n0(level!)}%` : undefined },
          { label: 'Full charge cycles', value: capNow ? n1(kwh / capNow) : '–' },
          { label: 'Charges', value: charges.length },
          { label: 'Energy added', value: `${n0(kwh)} kWh` },
        ]} />
        <p className="ri-note">
          {capacity.length >= 4
            ? `Health compares the recent 14-day warm peak (90th percentile) with the first 14-day baseline (${monthDay(capacity[0]?.day ?? first)}), so cold-weather BMS dips do not look like permanent wear.`
            : `Health compares today’s usable capacity with the first day of data (${monthDay(capacity[0]?.day ?? first)}).`}
          {' '}The factory figure is not in the data.
          {coldCap && ` Today’s reading (${n1(coldCap.todayKwh)} kWh) is temporarily below the recent warm peak (${n1(coldCap.warmPeakKwh)} kWh) — typical cold-pack shrinkage.`}
          {capValues.length > 1 && ` Day-to-day readings move between ${n1(cmin)} and ${n1(cmax)} kWh, so a change under about 1 kWh is noise, not wear.`}
        </p>
      </section>

      <ParkedDrainWave
        days30={days30}
        today={today}
        summaries={summaries}
        activeDay={activeDay}
        onSelectDay={setPickedDay}
        selectedSummary={selectedSummary}
        dayBounds={dayBounds ? { minStart: dayBounds.minStart, maxEnd: dayBounds.maxEnd } : null}
        parkedTimeline={parkedTimeline}
        dayEvents={dayEvents}
        socPoints={eventsQuery.data?.soc_points ?? []}
        dayEnergy={dayEnergy}
        locationCategory={locationCategory}
        trips={trips}
        usableKwh={capNow}
        currentSoc={level}
        fahrenheit={fahrenheit}
        copiedDay={copiedDay}
        onCopyReport={() => void handleCopyReport()}
      />

      <Card title="Usable capacity" sub="14-day trend & ambient temperature" index={2}>
        <Legend items={[
          { label: '14-day avg', color: 'var(--ri-acc)', line: true },
          { label: 'Mild', color: 'var(--ri-home)' },
          { label: `Cold (${coldThresholdLabel})`, color: '#38bdf8' },
          { label: `Hot (${hotThresholdLabel})`, color: 'var(--ri-office)' },
        ]} />
        {capacityTrend.points.length ? <Chart title="Usable capacity" render={(w, big) => (
          <LineChart
            width={w}
            big={big}
            height={145}
            label="Usable capacity the car reports, by day with 14-day rolling average"
            color="var(--ri-home)"
            lineOpacity={0.35}
            dots
            points={capacityTrend.points.map(c => {
              const dotColor = c.tempBand === 'cold'
                ? '#38bdf8'
                : c.tempBand === 'hot'
                  ? 'var(--ri-office)'
                  : 'var(--ri-home)';
              const tempLine = c.tempC != null
                ? `Outside ${formatTempReading(c.tempC, fahrenheit)}${c.tempBand === 'cold' ? ' (cold)' : c.tempBand === 'hot' ? ' (hot)' : ''}`
                : 'Outside temp not reported';
              return {
                x: c.index,
                y: c.kwh,
                color: dotColor,
                tip: tip(
                  `${n1(c.kwh)} kWh · ${monthDay(c.day)}`,
                  `14-day avg: ${n1(c.rolling14Kwh)} kWh`,
                  tempLine,
                ),
              };
            })}
            overlay={capacityTrend.points.length > 1 ? {
              points: capacityTrend.points.map(c => ({ x: c.index, y: c.rolling14Kwh })),
              color: 'var(--ri-acc)',
              width: 2.25,
            } : undefined}
            yDomain={[Math.floor(cmin) - 1, Math.ceil(cmax) + 1]}
            ticks={[Math.floor(cmin) - 1, Math.ceil(cmax) + 1]}
            tickFormat={v => `${v} kWh`}
            endLabels={[
              [0, n1(capacityTrend.points[0]!.kwh), 'start'],
              [-1, n1(capacityTrend.points[capacityTrend.points.length - 1]!.kwh), 'end'],
            ]}
            xLabels={[
              [0, monthDay(capacityTrend.points[0]!.day), 'start'],
              [capacityTrend.points.length - 1, 'Today', 'end'],
            ]}
          />
        )} table={() => <DataTable caption="Usable capacity by day" head={['Day', 'Usable capacity', '14-day avg', 'Outside temp']}
          rows={[...capacityTrend.points].reverse().map(c => [
            weekdayMonthDay(c.day),
            `${n1(c.kwh)} kWh`,
            `${n1(c.rolling14Kwh)} kWh`,
            c.tempC != null ? formatTempReading(c.tempC, fahrenheit) : '–',
          ])} />} />
          : <p className="ri-empty">The car has not reported its usable capacity yet.</p>}
        {capacityTrend.rollingStart != null && capacityTrend.rollingEnd != null && (
          <p className="ri-note">
            Yellow line smooths daily BMS swings into a 14-day trend ({n1(capacityTrend.rollingStart)} → {n1(capacityTrend.rollingEnd)} kWh). Cold days ({capacityTrend.coldCount}) often report lower temporary capacity.
          </p>
        )}
      </Card>

      <Card title="Battery level each day" sub="lowest to highest" index={3}>
        <Legend items={[{ label: 'Daily range', color: 'var(--ri-acc)' }, ...(limit != null ? [{ label: `Limit ${n0(limit)}%`, color: 'var(--ri-t2)', line: true, dashed: true }] : [])]} />
        {band.length ? <Chart title="Battery level each day" render={(w, big) => (
          <RangeBars width={w} big={big} height={160} label="Daily battery range" count={days.length} limit={limit}
            startLabel={monthDay(days[0]!)} endLabel="Today"
            bars={band.map(b => ({ index: b.index, lo: b.lo, hi: b.hi, color: 'var(--ri-acc)', tip: tip(weekdayMonthDay(b.day), `${n0(b.lo)}% – ${n0(b.hi)}%`) }))} />
        )} table={() => <DataTable caption="Battery level each day" head={['Day', 'Lowest', 'Highest']}
          rows={[...band].reverse().map(b => [weekdayMonthDay(b.day), `${n0(b.lo)}%`, `${n0(b.hi)}%`])} />} />
          : <p className="ri-empty">No battery readings yet.</p>}
      </Card>
    </>
  );
}
