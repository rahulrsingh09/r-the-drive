import React from 'react';
import { useIdleDrainEvents, useParkedEnergy, useStateTimeline } from '@panda/hooks';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { usableCapacityNow } from '../../../lib/batteryHealth';
import { BarChart, Card, Chart, CountUp, DataTable, Fold, Legend, tip } from '../chartKit';
import { Kpi, Spec } from '../controls';
import type { InsightsData } from '../InsightsContext';
import { averageWhMi, monthDay, n0, n1, n2, usd, weekdayMonthDay, type CapacityDay } from '../insightsModel';
import {
  buildParkedOnlyTimeline, diagnoseParkedDay, formatServiceReport, inferParkedLocation, pickDefaultParkedDay, type ParkedDaySummary,
} from '../parkedDiagnostics';
import { PARKED_WHY, dayWhyText, worstParkedDays, type ParkedLoss, type ParkedLossDay, type ParkedWhyKey } from '../parkedLossModel';
import { selectDayParkedEnergy } from '../parkedWaveModel';
import { ParkedDrainWave } from './ParkedDrainWave';
import { useParkedData } from './useParkedData';

const SEVEN_DAYS_MS = 168 * 3_600_000;

/** "What do I lose while parked?": how much, what it cost, on which days and what was on at the time. */
export function ParkedTab({ data, capacity }: { data: InsightsData; capacity: CapacityDay[] }) {
  const usableKwh = usableCapacityNow(capacity);
  const { span, days30, summaries, loss, loading, whyLoading, failed } = useParkedData(data, usableKwh, true);
  const [pickedDay, setPickedDay] = React.useState<string | null>(null);
  const [dayOpen, setDayOpen] = React.useState(false);
  const dayRef = React.useRef<HTMLDivElement>(null);
  const openDay = (day: string) => {
    setPickedDay(day);
    setDayOpen(true);
    window.requestAnimationFrame?.(() => dayRef.current?.scrollIntoView?.({ block: 'start' }));
  };

  if (loading) return <div className="ri-card ri-pad ri-skel ri-wide" role="status" aria-busy="true" aria-label="Loading parked time" />;
  if (failed) return <p className="ri-card ri-pad ri-empty ri-wide" role="alert">Parked time did not load. Check the connection and try again.</p>;
  if (!loss) return <p className="ri-card ri-pad ri-empty ri-wide">No parked periods of 3 hours or more in the last 30 days yet.</p>;

  return (
    <>
      <LossCard loss={loss} days30={days30} whMi={averageWhMi(data.trips)} onSelectDay={openDay} selected={dayOpen ? pickedDay : null} />
      <WhyCard loss={loss} loading={whyLoading} />
      <WorstDaysCard days={loss.days} onSelectDay={openDay} />
      <RecordedCard loss={loss} />
      <h2 className="ri-more-h ri-wide">Look closer</h2>
      <div ref={dayRef} className="ri-wide ri-fold-anchor">
        <Fold title="One day, hour by hour" sub="battery line and what was on" open={dayOpen} onOpenChange={setDayOpen} bare>
          <ParkedDayDetail data={data} span={span} days30={days30} summaries={summaries} usableKwh={usableKwh}
            pickedDay={pickedDay} onPickDay={setPickedDay} />
        </Fold>
      </div>
    </>
  );
}

function LossCard({ loss, days30, whMi, onSelectDay, selected }: {
  loss: ParkedLoss; days30: readonly string[]; whMi: number | null; onSelectDay: (day: string) => void; selected: string | null;
}) {
  const byDay = new Map(loss.days.map(d => [d.day, d]));
  const keys = loss.why.map(row => row.key);
  const rows = [...loss.days].reverse();
  return (
    <section className="ri-card ri-pad ri-rise ri-wide" aria-label="Battery lost while parked">
      <Kpi label="Battery lost while parked, last 30 days" aside={<>{n0(loss.hours / 24)} {Math.round(loss.hours / 24) === 1 ? 'day' : 'days'}<br />parked</>}>
        {loss.perDayPct == null ? <span className="ri-muted">–</span> : <><CountUp value={loss.perDayPct} decimals={1} /><small>% a day</small></>}
      </Kpi>
      <Spec className="ri-spec-in" items={[
        { label: 'Energy', value: loss.kwh != null ? `${n1(loss.kwh)} kWh` : 'Not reported' },
        {
          label: 'Cost', value: loss.costUsd != null ? `about ${usd(loss.costUsd)}` : 'Not known yet',
          note: loss.pricePerKwh != null ? `at your average of $${loss.pricePerKwh.toFixed(2)} per kWh` : 'add a cost to a charge to see it',
        },
        ...(loss.kwh != null && whMi ? [{ label: 'Range', value: `about ${n0(loss.kwh * 1000 / whMi)} mi`, note: 'at your average use' }] : []),
        { label: 'In total', value: `${n1(loss.lossPct)}%`, note: 'of a full battery' },
      ]} />
      <div className="ri-gap">
        {keys.length > 1 && <Legend items={keys.map(key => PARKED_WHY[key])} />}
        <Chart title="Battery lost while parked, by day" render={(w, big) => (
          <BarChart width={w} big={big} label="Battery percent lost while parked, by day"
            selectedIndex={selected ? days30.indexOf(selected) : null}
            onSelect={index => { const day = days30[index]; if (day && byDay.has(day)) onSelectDay(day); }}
            bars={days30.map((key, index) => {
              const day = byDay.get(key);
              const label = index === 0 ? monthDay(key) : index === days30.length - 1 ? 'Today' : '';
              if (!day) return { label, segs: [{ v: 0, color: PARKED_WHY.not_explained.color, tip: tip(weekdayMonthDay(key), 'No parked time of 3 hours or more') }] };
              const text = tip(
                `${n1(day.lossPct)}% · ${weekdayMonthDay(key)}`,
                [day.kwh != null ? `${n1(day.kwh)} kWh` : null, day.costUsd != null ? usd(day.costUsd) : null, `${n0(day.hours)} h parked`].filter(Boolean).join(' · '),
                ...keys.filter(k => (day.why[k] ?? 0) >= 0.05).map(k => `${PARKED_WHY[k].label}: ${n1(day.why[k]!)} kWh`),
                ...day.causes.map(c => c.label),
              );
              return { label, segs: barParts(day, keys).map(part => ({ ...part, tip: text })) };
            })} />
        )} table={() => <DataTable caption="Battery lost while parked, by day" head={['Day', 'Parked', 'Lost', 'Energy', 'Cost', 'Why']}
          rows={rows.map(d => [weekdayMonthDay(d.day), `${n0(d.hours)} h`, `${n1(d.lossPct)}%`, d.kwh != null ? `${n1(d.kwh)} kWh` : '–', d.costUsd != null ? usd(d.costUsd) : '–', dayWhyText(d)])} />} />
      </div>
      <p className="ri-note">Tap a day to see it hour by hour. Parked time under 3 hours is left out.</p>
    </section>
  );
}

/** A day's bar: the battery percent lost, split by the share of energy each cause used. */
function barParts(day: ParkedLossDay, keys: readonly ParkedWhyKey[]) {
  const total = Object.values(day.why).reduce((a, b) => a + b, 0);
  if (total <= 0) return [{ v: day.lossPct, color: PARKED_WHY.not_explained.color }];
  return keys.map(key => ({ v: (day.why[key] ?? 0) / total * day.lossPct, color: PARKED_WHY[key].color }));
}

/** Why the battery dropped: the month's parked energy by cause, in kWh and dollars. */
function WhyCard({ loss, loading }: { loss: ParkedLoss; loading: boolean }) {
  const top = loss.why.find(row => row.key !== 'not_explained');
  return (
    <Card title="Why it was lost" sub="last 30 days" wide index={1}>
      {loading ? <p className="ri-empty" role="status">Reading what the car reported for each park…</p>
        : !top ? <p className="ri-empty">Rivian has not reported where the energy went yet. The list below shows what was on.</p> : (
          <>
            <p className="ri-why-lead">{PARKED_WHY[top.key].label} used the most: <b className="ri-num">{n1(top.kwh)} kWh</b>
              {top.costUsd != null && <>, about <b className="ri-num">{usd(top.costUsd)}</b></>}.</p>
            <div className="ri-stack" role="img" aria-label={loss.why.map(row => `${PARKED_WHY[row.key].label} ${n0(row.sharePct)}%`).join(', ')}>
              {loss.why.map(row => <div key={row.key} style={{ width: `${row.sharePct}%`, background: PARKED_WHY[row.key].color }}
                data-tip={tip(PARKED_WHY[row.key].label, `${n1(row.kwh)} kWh · ${n0(row.sharePct)}%`)} />)}
            </div>
            <ul className="ri-why">
              {loss.why.map(row => (
                <li key={row.key} data-parked-why={row.key}>
                  <i className="ri-sw" style={{ background: PARKED_WHY[row.key].color }} />
                  <span><b>{PARKED_WHY[row.key].label}</b><small className="ri-muted">{PARKED_WHY[row.key].detail}</small></span>
                  <span className="ri-num"><b>{n0(row.sharePct)}%</b><small className="ri-muted">
                    {n1(row.kwh)} kWh{row.costUsd != null ? ` · ${usd(row.costUsd)}` : ''}
                  </small></span>
                </li>
              ))}
            </ul>
          </>
        )}
      {loss.gaugePct >= 0.5 && <p className="ri-note">{n1(loss.gaugePct)}% of the drop was the battery gauge correcting itself. No energy was used for it.</p>}
    </Card>
  );
}

/** Loss on the days something was on, next to the days with nothing recorded. */
function RecordedCard({ loss }: { loss: ParkedLoss }) {
  const top = Math.max(...loss.groups.map(g => g.perDayPct), 0.1);
  return (
    <Card title="With something on" sub="% lost a day" index={3}>
      <ul className="ri-bars">
        {loss.groups.map(g => (
          <li key={g.key}>
            <span>{g.label} <small className="ri-muted">{g.days} {g.days === 1 ? 'day' : 'days'}</small></span>
            <b className="ri-num">{n1(g.perDayPct)}%</b>
            <i aria-hidden="true"><i style={{ width: `${Math.max(2, g.perDayPct / top * 100)}%`, background: g.color }} /></i>
          </li>
        ))}
      </ul>
      <p className="ri-note">Compares days by what the car recorded. A day with two things on counts in both, so a higher number is a likely cause, not a proven one.</p>
    </Card>
  );
}

function WorstDaysCard({ days, onSelectDay }: { days: readonly ParkedLossDay[]; onSelectDay: (day: string) => void }) {
  const worst = worstParkedDays(days);
  return (
    <Card title="Days that lost the most" index={2}>
      {worst.length ? (
        <ul className="ri-daylist">
          {worst.map(d => (
            <li key={d.day}>
              <button type="button" onClick={() => onSelectDay(d.day)}>
                <span><b>{weekdayMonthDay(d.day)}</b><small className="ri-muted">{dayWhyText(d)}</small></span>
                <span className="ri-num"><b>{n1(d.lossPct)}%</b><small className="ri-muted">
                  {[d.kwh != null ? `${n1(d.kwh)} kWh` : null, d.costUsd != null ? usd(d.costUsd) : null].filter(Boolean).join(' · ') || `${n2(d.hours / 24)} days`}
                </small></span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="ri-empty">No day lost a measurable amount.</p>}
    </Card>
  );
}

/** The battery line of one parked day with its recorded activity. */
function ParkedDayDetail({ data, span, days30, summaries, usableKwh, pickedDay, onPickDay }: {
  data: InsightsData;
  span: { fromIso: string; toIso: string };
  days30: string[];
  summaries: Map<string, ParkedDaySummary>;
  usableKwh: number | null;
  pickedDay: string | null;
  onPickDay: (day: string) => void;
}) {
  const { trips, today, status, vehicleId } = data;
  const spanEnergy = useParkedEnergy(vehicleId, span.fromIso, span.toIso);
  const defaultDay = React.useMemo(() => pickDefaultParkedDay(days30, summaries), [days30, summaries]);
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

  return (
    <ParkedDrainWave
      days30={days30}
      today={today}
      summaries={summaries}
      activeDay={activeDay}
      onSelectDay={onPickDay}
      selectedSummary={selectedSummary}
      dayBounds={dayBounds ? { minStart: dayBounds.minStart, maxEnd: dayBounds.maxEnd } : null}
      parkedTimeline={parkedTimeline}
      dayEvents={dayEvents}
      socPoints={eventsQuery.data?.soc_points ?? []}
      dayEnergy={dayEnergy}
      locationCategory={locationCategory}
      trips={trips}
      usableKwh={usableKwh}
      currentSoc={status?.battery_level ?? null}
      fahrenheit={fahrenheit}
      copiedDay={copiedDay}
      onCopyReport={() => void handleCopyReport()}
    />
  );
}
