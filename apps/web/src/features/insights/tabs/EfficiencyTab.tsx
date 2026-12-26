import React from 'react';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { EFFICIENCY_UNITS, EFFICIENCY_UNIT_ORDER, useEfficiencyUnit, type EfficiencyUnit } from '../../r-experience/efficiencyUnit';
import { BarChart, Card, Chart, CountUp, DataTable, LineChart, Scatter, tip } from '../chartKit';
import { Kpi, Seg } from '../controls';
import { ACTIVITY_PATH, type InsightsData } from '../InsightsContext';
import {
  ELEVATION_BANDS, SHORT_TRIP_MI, SPEED_BAND_BUCKETS, TRIP_LENGTH_BUCKETS, averageWhMi, cToF, dayRange,
  elevationBandOf, inWeek, measured, monthDay, n0, n1, niceTicks, sum, weeksFrom,
} from '../insightsModel';
import { redactTripTitle, usePrivacyMode } from '../../privacy/privacyMode';
import { fullBatteryMiles, realWorldRangeBands } from '../insightsExtras';

const NICE_STEP: Record<EfficiencyUnit, number> = { wh_mi: 100, mi_kwh: 1, kwh_100mi: 10 };
const UNIT_OPTIONS = EFFICIENCY_UNIT_ORDER.map(u => [u, EFFICIENCY_UNITS[u].label] as const);
const GRANULARITY_OPTIONS = [
  ['trip', 'By trip'],
  ['day', 'By day'],
  ['week', 'By week'],
] as const;
type Granularity = (typeof GRANULARITY_OPTIONS)[number][0];

const MAX_TRIP_POINTS = 40;
const MAX_DAY_POINTS = 60;

export function EfficiencyTab({ data, capacityKwh = null }: { data: InsightsData; capacityKwh?: number | null }) {
  const { trips, first, today } = data;
  const redacted = usePrivacyMode();
  const { unit, setUnit, spec } = useEfficiencyUnit();
  const [granularity, setGranularity] = React.useState<Granularity | null>(null);
  const value = (whMi: number) => spec.fromWhMi(whMi);
  const text = (whMi: number | null) => (whMi == null ? '–' : value(whMi).toFixed(spec.decimals));
  const withUnit = (whMi: number | null) => (whMi == null ? '–' : `${text(whMi)} ${spec.label}`);
  const fahrenheit = getUnitPreferences().temperature_unit !== 'celsius';
  const temp = (c: number) => (fahrenheit ? cToF(c) : c);
  const tempUnit = fahrenheit ? ' °F' : ' °C';

  const T = measured(trips);
  const total = averageWhMi(trips);
  const isBetterThanAvg = (whMi: number) => {
    if (total == null) return true;
    return spec.lowerIsBetter ? whMi <= total : whMi >= total;
  };
  const vsAvgNote = (whMi: number) => {
    if (total == null || total <= 0) return null;
    const pct = ((value(whMi) - value(total)) / value(total)) * 100;
    const abs = Math.abs(pct);
    if (abs < 0.5) return 'On average';
    const better = isBetterThanAvg(whMi);
    return `${pct > 0 ? '+' : '−'}${n0(abs)}% (${better ? 'better' : 'higher use'} than avg)`;
  };

  const daily = React.useMemo(() => {
    const days = dayRange(first, today);
    return days
      .map(day => {
        const items = T.filter(t => t.day === day);
        const wh = averageWhMi(items);
        return wh != null ? { day, wh, miles: sum(items, t => t.miles), trips: items.length } : null;
      })
      .filter((x): x is { day: string; wh: number; miles: number; trips: number } => x != null)
      .slice(-MAX_DAY_POINTS);
  }, [T, first, today]);

  const weekly = React.useMemo(() => weeksFrom(first, today)
    .map(week => { const items = T.filter(t => inWeek(t.day, week)); return { week, wh: averageWhMi(items), miles: sum(items, t => t.miles) }; })
    .filter((x): x is { week: string; wh: number; miles: number } => x.wh != null), [T, first, today]);

  const recentTrips = React.useMemo(() => T.slice(-MAX_TRIP_POINTS), [T]);

  const activeGranularity: Granularity = granularity ?? (daily.length >= 4 ? 'day' : 'trip');

  const trendEntries = React.useMemo(() => {
    if (activeGranularity === 'trip') {
      return recentTrips.map(t => ({
        label: monthDay(t.day),
        wh: t.whMi!,
        miles: t.miles,
        title: redactTripTitle(t.title, { from: t.fromCategory, to: t.toCategory }, redacted),
        sub: `${monthDay(t.day)} · ${n1(t.miles)} mi`,
      }));
    }
    if (activeGranularity === 'day') {
      return daily.map(d => ({
        label: monthDay(d.day),
        wh: d.wh,
        miles: d.miles,
        title: monthDay(d.day),
        sub: `${d.trips} ${d.trips === 1 ? 'trip' : 'trips'} · ${n1(d.miles)} mi`,
      }));
    }
    return weekly.map(w => ({
      label: monthDay(w.week),
      wh: w.wh,
      miles: w.miles,
      title: `Week of ${monthDay(w.week)}`,
      sub: `${n0(w.miles)} mi`,
    }));
  }, [activeGranularity, daily, recentTrips, redacted, weekly]);

  const trendValues = trendEntries.map(e => value(e.wh));
  const rawMin = trendValues.length ? Math.min(...trendValues) : 0;
  const rawMax = trendValues.length ? Math.max(...trendValues) : 1;
  const spread = rawMax - rawMin || Math.abs(rawMax) * 0.1 || 1;
  const pad = spread * 0.14;
  const trendTicks = trendValues.length ? niceTicks(Math.max(0, rawMin - pad), rawMax + pad, 4) : [0, 1];
  const trendDomain: [number, number] = [trendTicks[0]!, trendTicks[trendTicks.length - 1]!];

  const trendPoints = trendEntries.map((e, i) => {
    const delta = vsAvgNote(e.wh);
    return {
      x: i,
      y: value(e.wh),
      color: isBetterThanAvg(e.wh) ? 'var(--ri-home)' : 'var(--ri-office)',
      tip: tip(withUnit(e.wh), `${e.title} · ${e.sub}`, ...(delta ? [delta] : [])),
    };
  });

  const bestIdx = trendEntries.length > 1
    ? trendEntries.reduce((best, e, i) => ((spec.lowerIsBetter ? e.wh < trendEntries[best]!.wh : e.wh > trendEntries[best]!.wh) ? i : best), 0)
    : -1;
  const worstIdx = trendEntries.length > 1
    ? trendEntries.reduce((worst, e, i) => ((spec.lowerIsBetter ? e.wh > trendEntries[worst]!.wh : e.wh < trendEntries[worst]!.wh) ? i : worst), 0)
    : -1;
  const endLabels: Array<[number, string, 'start' | 'middle' | 'end']> = trendEntries.length === 1
    ? [[0, text(trendEntries[0]!.wh), 'start']]
    : bestIdx >= 0 && worstIdx >= 0 && bestIdx !== worstIdx
      ? [
        [bestIdx, `Best ${text(trendEntries[bestIdx]!.wh)}`, bestIdx === 0 ? 'start' : bestIdx === trendEntries.length - 1 ? 'end' : 'middle'],
        [worstIdx, `High ${text(trendEntries[worstIdx]!.wh)}`, worstIdx === 0 ? 'start' : worstIdx === trendEntries.length - 1 ? 'end' : 'middle'],
      ]
      : [[0, text(trendEntries[0]!.wh), 'start'], [-1, text(trendEntries[trendEntries.length - 1]!.wh), 'end']];

  const withTemp = T.filter(t => t.tempC != null);
  const sortedY = withTemp.map(t => value(t.whMi!)).sort((a, b) => a - b);
  const q = (p: number) => sortedY[Math.floor(p * (sortedY.length - 1))] ?? 0;
  const step = NICE_STEP[unit];
  const ylo = Math.floor(q(0.02) / step) * step;
  const yhi = Math.max(ylo + step, Math.ceil(q(0.98) / step) * step);
  const yTicks = [ylo, Number(((ylo + yhi) / 2).toFixed(2)), yhi];
  const temps = withTemp.map(t => temp(t.tempC!)).sort((a, b) => a - b);
  const xTicks = temps.length ? niceTicks(temps[0]!, temps[temps.length - 1]!, 5) : [0, 1];
  const xDomain: [number, number] = [xTicks[0]!, xTicks[xTicks.length - 1]!];

  // Notes from the data: the warmer and the colder half of the trips, split at the median temperature.
  const medianC = withTemp.length ? [...withTemp].sort((a, b) => a.tempC! - b.tempC!)[Math.floor(withTemp.length / 2)]!.tempC! : null;
  const warm = medianC == null ? [] : withTemp.filter(t => t.tempC! >= medianC);
  const cold = medianC == null ? [] : withTemp.filter(t => t.tempC! < medianC);
  const tempNote = warm.length >= 3 && cold.length >= 3
    ? `Trips at ${n0(temp(medianC!))}${tempUnit} or warmer averaged ${withUnit(averageWhMi(warm))}. Colder trips averaged ${withUnit(averageWhMi(cold))}.`
    : '';

  const buckets = TRIP_LENGTH_BUCKETS.map(([label, lo, hi]) => {
    const items = T.filter(t => t.miles >= lo && t.miles < hi);
    return { label, count: items.length, wh: averageWhMi(items) };
  });
  const filled = buckets.filter(b => b.wh != null);
  const highestUseBucket = filled.length > 1 ? filled.reduce((a, b) => (b.wh! > a.wh! ? b : a)) : null;
  const lowestUseBucket = filled.length > 1 ? filled.reduce((a, b) => (b.wh! < a.wh! ? b : a)) : null;
  const bestBucket = spec.lowerIsBetter ? lowestUseBucket : highestUseBucket;
  const worstBucket = spec.lowerIsBetter ? highestUseBucket : lowestUseBucket;

  const speedBuckets = SPEED_BAND_BUCKETS.map(([label, lo, hi]) => {
    const items = T.filter(t => t.avgMph != null && t.avgMph >= lo && t.avgMph < hi);
    return { label, count: items.length, miles: sum(items, t => t.miles), wh: averageWhMi(items) };
  });
  const speedFilled = speedBuckets.filter(b => b.wh != null);
  const speedHighestUse = speedFilled.length > 1 ? speedFilled.reduce((a, b) => (b.wh! > a.wh! ? b : a)) : null;
  const speedLowestUse = speedFilled.length > 1 ? speedFilled.reduce((a, b) => (b.wh! < a.wh! ? b : a)) : null;
  const speedBest = spec.lowerIsBetter ? speedLowestUse : speedHighestUse;
  const speedWorst = spec.lowerIsBetter ? speedHighestUse : speedLowestUse;

  const elevationBuckets = ELEVATION_BANDS.map(({ key, label }) => {
    const items = T.filter(t => elevationBandOf(t) === key);
    return { key, label, count: items.length, miles: sum(items, t => t.miles), wh: averageWhMi(items) };
  });
  const elevFilled = elevationBuckets.filter(b => b.wh != null);
  const elevHighestUse = elevFilled.length > 1 ? elevFilled.reduce((a, b) => (b.wh! > a.wh! ? b : a)) : null;
  const elevLowestUse = elevFilled.length > 1 ? elevFilled.reduce((a, b) => (b.wh! < a.wh! ? b : a)) : null;
  const elevBest = spec.lowerIsBetter ? elevLowestUse : elevHighestUse;
  const elevWorst = spec.lowerIsBetter ? elevHighestUse : elevLowestUse;
  const climbBucket = elevationBuckets.find(b => b.key === 'climb');
  const flatBucket = elevationBuckets.find(b => b.key === 'flat');
  const climbPenaltyPct = climbBucket?.wh != null && flatBucket?.wh != null && flatBucket.wh > 0
    ? ((climbBucket.wh - flatBucket.wh) / flatBucket.wh) * 100
    : null;

  const rangeBands = React.useMemo(() => realWorldRangeBands(T, capacityKwh), [T, capacityKwh]);
  const fullMiles = fullBatteryMiles(trips, capacityKwh);
  const hasRangeBands = rangeBands.some((band) => band.miles != null);

  const granularityLabel = activeGranularity === 'trip'
    ? 'Efficiency per trip'
    : activeGranularity === 'day'
      ? 'Efficiency per day'
      : 'Efficiency per week';
  const granularityHead = activeGranularity === 'trip' ? 'Trip' : activeGranularity === 'day' ? 'Day' : 'Week';

  return (
    <>
      {fullMiles != null ? (
        <section className="ri-card ri-pad ri-rise ri-wide" aria-label="Range on a full battery">
          <Kpi label="On a full battery, the way you drive" aside={<>{n1(capacityKwh!)} kWh usable<br />{withUnit(total)}</>}>
            <CountUp value={fullMiles} /><small>mi</small>
          </Kpi>
          {hasRangeBands ? (
            <div className="ri-range-strip" aria-label="Real-world range at 100%">
              <div className="ri-range-kicker">By kind of driving</div>
              <div className="ri-range-cols">
                {rangeBands.map((band) => (
                  <div key={band.key} className="ri-range-cell">
                    <span className="ri-range-lbl">{band.label} <small>{band.sub}</small></span>
                    <strong className="ri-num">{band.miles != null ? `${n0(band.miles)} mi` : '–'}</strong>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="ri-card ri-pad ri-rise ri-wide" aria-label="Average efficiency">
        <Kpi label="Average efficiency" aside={<>{T.length} {T.length === 1 ? 'trip' : 'trips'}<br />{spec.lowerIsBetter ? 'Lower is better.' : 'Higher is better.'}</>}>
          {total == null ? <span className="ri-muted">–</span> : <><CountUp key={unit} value={value(total)} decimals={spec.decimals} /><small>{spec.label}</small></>}
        </Kpi>
        <div className="ri-eff-controls">
          <Seg small className="ri-unitseg" label="Efficiency unit" value={unit} options={UNIT_OPTIONS} onChange={setUnit} />
          <Seg small className="ri-granseg" label="Chart granularity" value={activeGranularity} options={GRANULARITY_OPTIONS} onChange={setGranularity} />
        </div>
        <div className="ri-gap">
          {trendPoints.length ? <Chart title={granularityLabel} render={(w, big) => (
            <LineChart
              width={w}
              big={big}
              label={granularityLabel}
              color="var(--ri-home)"
              dots
              points={trendPoints}
              yDomain={trendDomain}
              ticks={trendTicks}
              tickFormat={v => v.toFixed(spec.decimals)}
              referenceLine={total != null ? { y: value(total), label: `Avg ${text(total)}` } : undefined}
              endLabels={endLabels}
              xLabels={trendEntries.map((e, i) => [i, e.label, i === 0 ? 'start' : i === trendEntries.length - 1 ? 'end' : 'middle'] as [number, string, 'start' | 'middle' | 'end'])}
              xDomain={trendEntries.length > 1 ? undefined : [-1, 1]}
            />
          )} table={() => <DataTable caption={granularityLabel} head={[granularityHead, spec.label, 'Miles']}
            rows={[...trendEntries].reverse().map(e => [e.title, text(e.wh), n1(e.miles)])} />} />
            : <p className="ri-empty">No trip of {SHORT_TRIP_MI} mi or more with an energy reading yet.</p>}
        </div>
        <p className="ri-note">Trips under {SHORT_TRIP_MI} miles are left out. Their battery readings are too coarse to measure.</p>
        <p className="ri-note">Blue dots beat your {text(total)} {spec.label} average; orange dots used more energy.</p>
      </section>

      <h2 className="ri-more-h ri-wide">Look closer</h2>

      <Card title="Efficiency and outside temperature" fold sub="each dot is a trip" index={1}>
        {withTemp.length ? <Chart title="Efficiency and outside temperature" render={(w, big) => (
          <Scatter width={w} big={big} label="Efficiency by outside temperature" color="var(--ri-home)" xDomain={xDomain} yDomain={[yTicks[0]!, yTicks[2]!]}
            xTicks={xTicks} xUnit={tempUnit} yTicks={yTicks}
            points={withTemp.map(t => {
              const title = redactTripTitle(t.title, { from: t.fromCategory, to: t.toCategory }, redacted);
              return {
                x: temp(t.tempC!), y: Math.max(yTicks[0]!, Math.min(yTicks[2]!, value(t.whMi!))), r: 3 + Math.min(4, Math.sqrt(t.miles) * 0.7),
                tip: tip(`${withUnit(t.whMi)} · ${n0(temp(t.tempC!))}${tempUnit}`, `${title} · ${n1(t.miles)} mi`),
              };
            })} />
        )} table={() => <DataTable caption="Efficiency by outside temperature" head={['Trip', 'Temperature', spec.label]}
          rows={withTemp.map(t => [
            redactTripTitle(t.title, { from: t.fromCategory, to: t.toCategory }, redacted),
            `${n0(temp(t.tempC!))}${tempUnit}`,
            text(t.whMi),
          ])} />} />
          : <p className="ri-empty">No trip has an outside temperature yet.</p>}
        <p className="ri-note">{tempNote ? `${tempNote} ` : ''}Larger dots are longer trips.</p>
      </Card>

      <Card title="Efficiency by trip length" fold sub={spec.label} index={2} link={{ to: ACTIVITY_PATH, label: 'See every trip', search: { filter: 'trips' } }}>
        <Chart title="Efficiency by trip length" render={(w, big) => (
          <BarChart width={w} big={big} label="Efficiency by trip length" bars={buckets.map(b => {
            const delta = b.wh != null ? vsAvgNote(b.wh) : null;
            const barColor = b === bestBucket
              ? 'var(--ri-home)'
              : b === worstBucket
                ? 'var(--ri-office)'
                : 'var(--ri-acc)';
            return {
              label: b.label,
              top: b.wh != null ? text(b.wh) : '',
              segs: [{
                v: b.wh != null ? value(b.wh) : 0,
                color: barColor,
                tip: tip(b.label, `${withUnit(b.wh)} · ${b.count} ${b.count === 1 ? 'trip' : 'trips'}`, ...(delta ? [delta] : [])),
              }],
            };
          })} />
        )} table={() => <DataTable caption="Efficiency by trip length" head={['Trip length', 'Trips', spec.label]}
          rows={buckets.map(b => [b.label, b.count, text(b.wh)])} />} />
        {highestUseBucket && lowestUseBucket && highestUseBucket !== lowestUseBucket && (
          <p className="ri-note">{highestUseBucket.label} trips used the most energy per mile. {lowestUseBucket.label} trips used the least.</p>
        )}
      </Card>

      <Card title="Efficiency by speed" fold sub="average trip speed" index={3}>
        {speedFilled.length ? <Chart title="Efficiency by speed" render={(w, big) => (
          <BarChart width={w} big={big} label="Efficiency by speed band" bars={speedBuckets.map(b => {
            const delta = b.wh != null ? vsAvgNote(b.wh) : null;
            const barColor = b === speedBest
              ? 'var(--ri-home)'
              : b === speedWorst
                ? 'var(--ri-office)'
                : 'var(--ri-acc)';
            return {
              label: b.label,
              top: b.wh != null ? text(b.wh) : '',
              segs: [{
                v: b.wh != null ? value(b.wh) : 0,
                color: barColor,
                tip: tip(b.label, `${withUnit(b.wh)} · ${b.count} ${b.count === 1 ? 'trip' : 'trips'} (${n0(b.miles)} mi)`, ...(delta ? [delta] : [])),
              }],
            };
          })} />
        )} table={() => <DataTable caption="Efficiency by speed" head={['Speed band', 'Trips', 'Miles', spec.label]}
          rows={speedBuckets.map(b => [b.label, b.count, n0(b.miles), text(b.wh)])} />} />
          : <p className="ri-empty">No measured trip with speed data yet.</p>}
        {speedHighestUse && speedLowestUse && speedHighestUse !== speedLowestUse && (
          <p className="ri-note">{speedHighestUse.label} cruising used the most energy per mile. {speedLowestUse.label} cruising used the least.</p>
        )}
      </Card>

      <Card title="Elevation impact" fold sub="net ft/mi climbed or descended" index={4}>
        {elevFilled.length ? <Chart title="Elevation impact" render={(w, big) => (
          <BarChart width={w} big={big} label="Efficiency by net elevation change" bars={elevationBuckets.map(b => {
            const delta = b.wh != null ? vsAvgNote(b.wh) : null;
            const barColor = b === elevBest
              ? 'var(--ri-home)'
              : b === elevWorst
                ? 'var(--ri-office)'
                : 'var(--ri-acc)';
            return {
              label: b.label,
              top: b.wh != null ? text(b.wh) : '',
              segs: [{
                v: b.wh != null ? value(b.wh) : 0,
                color: barColor,
                tip: tip(b.label, `${withUnit(b.wh)} · ${b.count} ${b.count === 1 ? 'trip' : 'trips'} (${n0(b.miles)} mi)`, ...(delta ? [delta] : [])),
              }],
            };
          })} />
        )} table={() => <DataTable caption="Elevation impact" head={['Grade', 'Trips', 'Miles', spec.label]}
          rows={elevationBuckets.map(b => [b.label, b.count, n0(b.miles), text(b.wh)])} />} />
          : <p className="ri-empty">No trip has elevation telemetry yet.</p>}
        <p className="ri-note">
          {climbPenaltyPct != null && climbPenaltyPct > 1
            ? `Net climbs (≥ 25 ft/mi) used ~${n0(climbPenaltyPct)}% more energy per mile than flat routes.`
            : 'Groups trips by net elevation gained or descended (≥ 25 ft climbed or lost per mile).'}
        </p>
      </Card>
    </>
  );
}
