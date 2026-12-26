import React from 'react';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { Card, Chart, CountUp, DataTable, Legend, LineChart, LookRow, RangeBars, tip } from '../chartKit';
import { Kpi, Spec } from '../controls';
import type { InsightsData } from '../InsightsContext';
import { batteryHealthSummary, coldCapacityNote, usableCapacityNow } from '../../../lib/batteryHealth';
import {
  batteryBand, buildCapacityTrend, dayRange, monthDay, n0, n1, sum, weekdayMonthDay, type CapacityDay,
} from '../insightsModel';
import { formatTempReading } from '../parkedDiagnostics';

export function BatteryTab({ data, capacity }: { data: InsightsData; capacity: CapacityDay[] }) {
  const { charges, trips, first, today, status } = data;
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

  const fahrenheit = getUnitPreferences().temperature_unit !== 'celsius';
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

      <Card title="Usable capacity" sub="14-day trend & ambient temperature" wide index={2}>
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

      <h2 className="ri-more-h ri-wide">Look closer</h2>

      <Card title="Battery level each day" fold sub="lowest to highest" index={3}>
        <Legend items={[{ label: 'Daily range', color: 'var(--ri-acc)' }, ...(limit != null ? [{ label: `Limit ${n0(limit)}%`, color: 'var(--ri-t2)', line: true, dashed: true }] : [])]} />
        {band.length ? <Chart title="Battery level each day" render={(w, big) => (
          <RangeBars width={w} big={big} height={160} label="Daily battery range" count={days.length} limit={limit}
            startLabel={monthDay(days[0]!)} endLabel="Today"
            bars={band.map(b => ({ index: b.index, lo: b.lo, hi: b.hi, color: 'var(--ri-acc)', tip: tip(weekdayMonthDay(b.day), `${n0(b.lo)}% – ${n0(b.hi)}%`) }))} />
        )} table={() => <DataTable caption="Battery level each day" head={['Day', 'Lowest', 'Highest']}
          rows={[...band].reverse().map(b => [weekdayMonthDay(b.day), `${n0(b.lo)}%`, `${n0(b.hi)}%`])} />} />
          : <p className="ri-empty">No battery readings yet.</p>}
      </Card>
      <LookRow tab="parked" title="Battery lost while parked" sub="how much, what it cost and when" />
    </>
  );
}
