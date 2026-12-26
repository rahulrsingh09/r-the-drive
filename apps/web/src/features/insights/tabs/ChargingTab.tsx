import React from 'react';
import { BarChart, Card, Chart, CountUp, DataTable, Legend, MultiLine, RangeBars, tip, type Series } from '../chartKit';
import { CategoryLegend, Kpi, Spec } from '../controls';
import { ACTIVITY_PATH, type InsightsData } from '../InsightsContext';
import {
  CATEGORIES, CATEGORY_COLOR, CATEGORY_LABEL, CATEGORY_WHERE, addDays, byCategory, dayRange, niceTicks, inWeek, mondayOf, monthDay, n0, n1, speedGroups, sum, topCategory,
  weekdayMonthDay, weeksFrom, type ChargeRow,
} from '../insightsModel';
import { useChargeCurves } from '../useInsightsData';
import { dcSweetSpotSummary } from '../insightsExtras';
import { redactPlaceName, usePrivacyMode } from '../../privacy/privacyMode';

const DC_COLORS = [
  'var(--ri-other)',
  'var(--ri-home)',
  'var(--ri-office)',
  'var(--ri-acc)',
  '#38bdf8',
  '#c084fc',
] as const;

const MAX_SELECTABLE_DC_CURVES = 8;

/** "DC fast · Kelso" for a DC charge, else the place name. */
export function chargeTitle(charge: ChargeRow, redacted = false) {
  const place = redactPlaceName(charge.placeName, { category: charge.category, kind: 'charge' }, redacted);
  return charge.dc ? `DC fast · ${place}` : place;
}

/** Charges with a curve to read. The newest first, at most this many. */
const CURVE_LIMIT = 150;

export function ChargingTab({ data, capacityKwh }: { data: InsightsData; capacityKwh: number | null }) {
  const { charges, first, today, vehicleId, status } = data;
  const redacted = usePrivacyMode();
  const [selectedSessionId, setSelectedSessionId] = React.useState<string | null>(null);

  // Always include DC fast charges first so heavy home AC charging never crowds out DC curves.
  const { dc, ac, ids } = React.useMemo(() => {
    const dcList = charges.filter(c => c.dc);
    const acList = charges.filter(c => !c.dc);
    const dcIds = dcList.slice(-CURVE_LIMIT).map(c => c.id);
    const remaining = Math.max(0, CURVE_LIMIT - dcIds.length);
    const acIds = remaining > 0 ? acList.slice(-remaining).map(c => c.id) : [];
    return { dc: dcList, ac: acList, ids: [...dcIds, ...acIds] };
  }, [charges]);
  const { curves } = useChargeCurves(vehicleId, ids);
  const kwh = sum(charges, c => c.kwh);
  const by = byCategory(charges);
  const top = topCategory(charges);
  const weeks = weeksFrom(first, today);
  const limit = status?.battery_limit ?? null;

  const dcSessions = React.useMemo(() => {
    const withCurves = dc.flatMap((charge) => {
      const pts = (curves.get(charge.id) ?? [])
        .filter(p => Number.isFinite(p.soc_pct) && Number.isFinite(p.power_kw) && p.power_kw > 0)
        .sort((a, b) => a.soc_pct - b.soc_pct);
      if (pts.length < 2) return [];
      const peakPt = pts.reduce((best, p) => (p.power_kw > best.power_kw ? p : best), pts[0]!);
      const durationHours = Math.max(0, (charge.end - charge.start) / 3_600_000);
      const meanCurveKw = pts.reduce((acc, p) => acc + p.power_kw, 0) / pts.length;
      const avgKw = charge.kwh > 0 && durationHours > 0.03 ? charge.kwh / durationHours : meanCurveKw;
      const highThreshold = Math.max(100, peakPt.power_kw * 0.7);
      const highPts = pts.filter(p => p.power_kw >= highThreshold);
      const highWindow = highPts.length >= 2
        ? `${n0(highPts[0]!.soc_pct)}%–${n0(highPts[highPts.length - 1]!.soc_pct)}%`
        : `${n0(peakPt.soc_pct)}%`;
      const place = redactPlaceName(charge.placeName, { category: charge.category, kind: 'charge' }, redacted);
      return [{
        charge,
        place,
        pts,
        peakKw: peakPt.power_kw,
        peakSoc: peakPt.soc_pct,
        avgKw,
        highThreshold,
        highWindow,
        socSpan: `${n0(charge.socStart ?? pts[0]!.soc_pct)}% → ${n0(charge.socEnd ?? pts[pts.length - 1]!.soc_pct)}%`,
      }];
    });
    return withCurves.slice(-MAX_SELECTABLE_DC_CURVES);
  }, [curves, dc, redacted]);

  const series: Series[] = dcSessions.map((item, index) => {
    const color = DC_COLORS[index % DC_COLORS.length]!;
    return {
      id: item.charge.id,
      name: `${monthDay(item.charge.day)} · ${item.place}`,
      dash: index >= DC_COLORS.length ? '6 4' : '',
      color,
      peak: {
        x: item.peakSoc,
        y: item.peakKw,
        label: `${n0(item.peakKw)} kW @ ${n0(item.peakSoc)}%`,
      },
      points: item.pts.map(p => ({
        x: p.soc_pct,
        y: p.power_kw,
        tip: tip(
          `${n0(p.power_kw)} kW at ${n0(p.soc_pct)}%`,
          `${monthDay(item.charge.day)} · ${item.place}`,
          `Peak ${n0(item.peakKw)} kW · Avg ${n0(item.avgKw)} kW`,
        ),
      })),
    };
  });

  const activeSessionIdx = selectedSessionId
    ? dcSessions.findIndex(s => s.charge.id === selectedSessionId)
    : -1;
  const focusedSession = activeSessionIdx >= 0
    ? dcSessions[activeSessionIdx]!
    : dcSessions.length
      ? dcSessions.reduce((best, item) => (item.peakKw > best.peakKw ? item : best), dcSessions[0]!)
      : null;
  const overallAvgDcKw = dcSessions.length
    ? dcSessions.reduce((acc, item) => acc + item.avgKw, 0) / dcSessions.length
    : null;

  const curveMax = Math.max(100, ...series.flatMap(s => s.points.map(p => p.y)));
  const curveTop = Math.ceil(curveMax / 50) * 50;
  const socs = series.flatMap(s => s.points.map(p => p.x));
  const socLo = socs.length ? Math.max(0, Math.floor(Math.min(...socs) / 10) * 10) : 0;
  const socHi = socs.length ? Math.min(100, Math.max(socLo + 20, Math.ceil(Math.max(...socs) / 10) * 10)) : 100;
  const socTicks = niceTicks(socLo, socHi, 5).filter(t => t >= socLo && t <= socHi);
  const yTicks = niceTicks(0, curveTop, 5).filter(t => t >= 0 && t <= curveTop);
  const speed = speedGroups(charges, curves);
  const sweetSpot = React.useMemo(() => dcSweetSpotSummary(dcSessions), [dcSessions]);

  const weekKwh = (week: string, pick: (c: ChargeRow) => boolean) => sum(charges.filter(c => inWeek(c.day, week) && pick(c)), c => c.kwh);

  // Calendar: whole weeks from the first Monday to the Sunday of this week.
  const cells = dayRange(mondayOf(first), addDays(mondayOf(today), 6));
  const dayKwh = new Map<string, number>();
  charges.forEach(c => dayKwh.set(c.day, (dayKwh.get(c.day) ?? 0) + c.kwh));
  const maxDay = Math.max(1, ...dayKwh.values());

  return (
    <>
      <section className="ri-card ri-pad ri-rise ri-wide" aria-label="Where you charge">
        <Kpi label="Where your energy comes from" aside={<>{charges.length} {charges.length === 1 ? 'charge' : 'charges'}<br />{n0(kwh)} kWh</>}>
          {top ? <><CountUp value={top.kwh / kwh * 100} /><small>% {CATEGORY_WHERE[top.category]}</small></> : <span className="ri-muted">–</span>}
        </Kpi>
        {top && <div className="ri-stack ri-gap" role="img" aria-label={by.filter(b => b.kwh).map(b => `${CATEGORY_LABEL[b.category]} ${n0(b.kwh)} kWh`).join(', ')}>
          {by.filter(b => b.kwh).map(b => <div key={b.category} style={{ width: `${b.kwh / kwh * 100}%`, background: CATEGORY_COLOR[b.category] }}
            data-tip={tip(CATEGORY_LABEL[b.category], `${n0(b.kwh)} kWh · ${n0(b.kwh / kwh * 100)}%`)} />)}
        </div>}
        <CategoryLegend />
      <Spec className="ri-spec-in" items={[
        { label: 'Energy added', value: `${n0(kwh)} kWh` },
        { label: 'Charges', value: charges.length, note: `${ac.length} AC · ${dc.length} DC` },
        { label: 'Full charge cycles', value: capacityKwh ? n1(kwh / capacityKwh) : '–', note: capacityKwh ? `energy added ÷ ${n1(capacityKwh)} kWh` : 'usable capacity not reported' },
        { label: 'DC share', value: kwh ? `${n0(sum(dc, c => c.kwh) / kwh * 100)}%` : '–' },
      ]} />
      </section>

      <Card title="Energy charged per week" sub="by place, kWh" wide index={1}>
        <CategoryLegend />
        <Chart title="Energy charged per week" render={(w, big) => (
          <BarChart width={w} big={big} label="Energy charged per week by place" bars={weeks.map(week => ({
            label: monthDay(week), top: n0(weekKwh(week, () => true)),
            segs: CATEGORIES.map(cat => { const v = weekKwh(week, c => c.category === cat); return { v, color: CATEGORY_COLOR[cat], tip: tip(`Week of ${monthDay(week)}`, `${CATEGORY_LABEL[cat]}: ${n1(v)} kWh`) }; }),
          }))} />
        )} table={() => <DataTable caption="Energy charged per week" head={['Week', 'Home', 'Office', 'Other']}
          rows={weeks.map(week => [monthDay(week), ...CATEGORIES.map(cat => n1(weekKwh(week, c => c.category === cat)))])} />} />
      </Card>

      <h2 className="ri-more-h ri-wide">Look closer</h2>

      <Card title="DC charging curve" fold sub="peak power & taper by battery %" wide index={1}>
        {series.length ? (
          <>
            {focusedSession && (
              <Spec
                className="ri-spec-in"
                items={[
                  {
                    label: activeSessionIdx >= 0 ? 'Session peak' : 'Highest DC peak',
                    value: `${n0(focusedSession.peakKw)} kW @ ${n0(focusedSession.peakSoc)}%`,
                    note: `${monthDay(focusedSession.charge.day)} · ${focusedSession.place} (${focusedSession.socSpan})`,
                  },
                  {
                    label: activeSessionIdx >= 0 ? 'Session average' : 'Average DC speed',
                    value: `${n0(activeSessionIdx >= 0 ? focusedSession.avgKw : overallAvgDcKw ?? focusedSession.avgKw)} kW`,
                    note: activeSessionIdx >= 0 ? `+${n1(focusedSession.charge.kwh)} kWh added` : `Across ${dcSessions.length} recent DC ${dcSessions.length === 1 ? 'session' : 'sessions'}`,
                  },
                  {
                    label: `Sustained ≥ ${n0(focusedSession.highThreshold)} kW`,
                    value: focusedSession.highWindow,
                    note: 'Battery level window near peak speed',
                  },
                  {
                    label: 'Sessions plotted',
                    value: `${dcSessions.length} DC`,
                    note: dc.length > dcSessions.length ? `Showing latest ${dcSessions.length} of ${dc.length}` : 'Tap a session chip below to isolate',
                  },
                ]}
              />
            )}

            <div className="ri-chips ri-gap" role="group" aria-label="Filter DC charging curve session">
              <button
                type="button"
                className="ri-chip"
                aria-pressed={activeSessionIdx < 0}
                onClick={() => setSelectedSessionId(null)}
              >
                All ({dcSessions.length})
              </button>
              {[...dcSessions].reverse().map((item) => {
                const origIdx = dcSessions.findIndex(s => s.charge.id === item.charge.id);
                const chipColor = DC_COLORS[origIdx % DC_COLORS.length]!;
                return (
                  <button
                    key={item.charge.id}
                    type="button"
                    className="ri-chip"
                    aria-pressed={selectedSessionId === item.charge.id}
                    onClick={() => setSelectedSessionId(prev => (prev === item.charge.id ? null : item.charge.id))}
                  >
                    <i className="ri-sw" style={{ background: chipColor }} />
                    {monthDay(item.charge.day)} · {n0(item.peakKw)} kW
                  </button>
                );
              })}
            </div>

            <Chart
              title="DC charging curve"
              render={(w, big) => (
                <MultiLine
                  width={w}
                  big={big}
                  label="DC charging power by battery level"
                  series={series}
                  xDomain={[socLo, socHi]}
                  yDomain={[0, curveTop]}
                  xTicks={socTicks}
                  xUnit="%"
                  yTicks={yTicks}
                  yUnit=" kW"
                  color={DC_COLORS[0]}
                  highlightIndex={activeSessionIdx >= 0 ? activeSessionIdx : null}
                />
              )}
              table={() => (
                <DataTable
                  caption="DC charging curve summary"
                  head={['Date', 'Place', 'SoC', 'Peak', 'Avg', 'Added']}
                  rows={[...dcSessions].reverse().map(item => [
                    monthDay(item.charge.day),
                    item.place,
                    item.socSpan,
                    `${n0(item.peakKw)} kW @ ${n0(item.peakSoc)}%`,
                    `${n0(item.avgKw)} kW`,
                    `${n1(item.charge.kwh)} kWh`,
                  ])}
                />
              )}
              />
            {sweetSpot ? <p className="ri-sweetspot">{sweetSpot}</p> : null}
          </>
        ) : <p className="ri-empty">No DC fast charge with power readings yet.</p>}
        <p className="ri-note">Tap any session chip or hover the curve to compare peak power and where charging tapers. Power is estimated from battery-level change where not directly reported.</p>
      </Card>

      <Card title="Start and end of each charge" fold sub="battery %" wide index={2} link={{ to: ACTIVITY_PATH, label: 'See every charge', search: { filter: 'charges' } }}>
        <CategoryLegend />
        {charges.length ? <Chart title="Start and end of each charge" render={(w, big) => (
          <RangeBars width={w} big={big} label="Battery level at the start and end of each charge" count={charges.length} limit={limit}
            startLabel={monthDay(charges[0]!.day)} endLabel={monthDay(charges[charges.length - 1]!.day)}
            bars={charges.flatMap((c, index) => c.socStart != null && c.socEnd != null ? [{
              index, lo: Math.min(c.socStart, c.socEnd), hi: Math.max(c.socStart, c.socEnd), color: CATEGORY_COLOR[c.category],
              tip: tip(`${chargeTitle(c, redacted)} · ${monthDay(c.day)}`, `${n0(c.socStart)}% → ${n0(c.socEnd)}% · +${n1(c.kwh)} kWh`),
            }] : [])} />
        )} table={() => <DataTable caption="Start and end of each charge" head={['Date', 'Place', 'Start', 'End', 'Added']}
          rows={charges.map(c => [
            monthDay(c.day),
            redactPlaceName(c.placeName, { category: c.category, kind: 'charge' }, redacted),
            c.socStart != null ? `${n0(c.socStart)}%` : '–',
            c.socEnd != null ? `${n0(c.socEnd)}%` : '–',
            `${n1(c.kwh)} kWh`,
          ])} />} />
          : <p className="ri-empty">No charges yet.</p>}
        {limit != null && <p className="ri-note">The dashed line is the charge limit, {n0(limit)}%.</p>}
      </Card>

      <Card title="Average charging speed" fold sub="kW" index={3}>
        <Chart title="Average charging speed" render={(w, big) => (
          <BarChart width={w} big={big} label="Average charging speed" bars={speed.map(g => ({
            label: g.label, top: g.kw ? `${n1(g.kw)} kW` : '', segs: [{ v: g.kw, color: g.color, tip: tip(g.label, `${n1(g.kw)} kW average · ${g.count} ${g.count === 1 ? 'charge' : 'charges'}`) }],
          }))} />
        )} table={() => <DataTable caption="Average charging speed" head={['Group', 'Charges', 'Average']}
          rows={speed.map(g => [g.label, g.count, g.kw ? `${n1(g.kw)} kW` : '–'])} />} />
        <p className="ri-note">Energy added ÷ the time until the battery stopped rising. Time plugged in after that does not count.</p>
      </Card>

      <Card title="AC and DC per week" fold sub="kWh" index={4}>
        <Legend items={[{ label: 'AC', color: CATEGORY_COLOR.home }, { label: 'DC fast', color: CATEGORY_COLOR.other }]} />
        <Chart title="AC and DC per week" render={(w, big) => (
          <BarChart width={w} big={big} height={140} label="AC and DC energy per week" bars={weeks.map(week => {
            const a = weekKwh(week, c => !c.dc); const d = weekKwh(week, c => c.dc);
            return { label: monthDay(week), top: n0(a + d), segs: [
              { v: a, color: CATEGORY_COLOR.home, tip: tip(`Week of ${monthDay(week)}`, `AC: ${n1(a)} kWh`) },
              { v: d, color: CATEGORY_COLOR.other, tip: tip(`Week of ${monthDay(week)}`, `DC: ${n1(d)} kWh`) },
            ] };
          })} />
        )} table={() => <DataTable caption="AC and DC per week" head={['Week', 'AC', 'DC']}
          rows={weeks.map(week => [monthDay(week), `${n1(weekKwh(week, c => !c.dc))} kWh`, `${n1(weekKwh(week, c => c.dc))} kWh`])} />} />
      </Card>

      <Card title="Charging calendar" fold sub="size = energy" index={5}>
        <CategoryLegend />
        <div className="ri-cal" role="table" aria-label="Charging calendar">
          <div role="row" className="ri-cal-row">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => <div key={i} role="columnheader" className="ri-wd">{x}</div>)}
          </div>
          {Array.from({ length: Math.ceil(cells.length / 7) }, (_, row) => (
            <div role="row" key={row} className="ri-cal-row">
              {cells.slice(row * 7, row * 7 + 7).map((day, col) => {
                const index = row * 7 + col;
                const items = charges.filter(c => c.day === day);
                const k = sum(items, c => c.kwh);
                const out = day < first || day > today;
                const size = k ? 34 + 54 * Math.sqrt(k / maxDay) : 0;
                let acc = 0;
                const cone = CATEGORIES.map(cat => {
                  const share = sum(items.filter(c => c.category === cat), c => c.kwh) / (k || 1) * 360;
                  const seg = share ? `${CATEGORY_COLOR[cat]} ${acc}deg ${acc + share}deg` : '';
                  acc += share; return seg;
                }).filter(Boolean).join(',');
                const text = k ? tip(weekdayMonthDay(day), ...items.map(c => `${chargeTitle(c, redacted)}: ${n1(c.kwh)} kWh`)) : undefined;
                return (
                  <div key={day} role="cell" className={`ri-c${out ? ' ri-out' : ''}${k ? ' ri-has' : ''}`} data-tip={text}
                    aria-label={out ? undefined : k ? text!.replace(/\n/g, '. ') : `${weekdayMonthDay(day)}, no charge`}>
                    {k > 0 && <i style={{ '--i': index, width: `${size}%`, height: `${size}%`, background: `conic-gradient(${cone})` } as React.CSSProperties} />}
                    <span aria-hidden="true">{out ? '' : Number(day.slice(8))}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </Card>

    </>
  );
}
