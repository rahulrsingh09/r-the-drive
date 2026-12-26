import React from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { batteryHealthSummary, usableCapacityNow } from '../../lib/batteryHealth';
import { useEfficiencyUnit } from '../r-experience/efficiencyUnit';
import { MiniBars, MiniLine } from './chartKit';
import type { InsightsData } from './InsightsContext';
import { fullBatteryMiles } from './insightsExtras';
import {
  CATEGORY_COLOR, CATEGORY_LABEL, CATEGORY_WHERE, averageWhMi, buildCapacityTrend, byCategory, inWeek, monthDay, n0, n1, sum,
  topCategory, usd, weeksFrom, type CapacityDay,
} from './insightsModel';
import { INSIGHT_QUESTIONS, type InsightTab } from './insightTabs';
import { useParkedData } from './tabs/useParkedData';

/** Weeks on the small charts. */
const MINI_WEEKS = 12;

function QuestionCard({ tab, answer, unit, line, index, children }: {
  tab: InsightTab; answer: React.ReactNode; unit?: string | undefined; line: React.ReactNode; index: number; children?: React.ReactNode;
}) {
  return (
    <Link to="/insights/$tab" params={{ tab }} className="ri-card ri-q ri-rise" style={{ '--i': index } as React.CSSProperties} data-insight-card={tab}>
      <span className="ri-q-h">{INSIGHT_QUESTIONS[tab]}<ChevronRight aria-hidden="true" /></span>
      <span className="ri-q-a ri-num">{answer}{unit && <small>{unit}</small>}</span>
      <span className="ri-q-l">{line}</span>
      {children}
    </Link>
  );
}

/** Insights start page: each card is one question with its number, one line and one small chart. */
export function InsightsOverview({ data, capacity }: { data: InsightsData; capacity: CapacityDay[] }) {
  const { trips, charges, first, today } = data;
  const { format, label: unitLabel } = useEfficiencyUnit();
  const capacityKwh = usableCapacityNow(capacity);
  const parked = useParkedData(data, capacityKwh);
  const weeks = weeksFrom(first, today).slice(-MINI_WEEKS);

  const miles = sum(trips, t => t.miles);
  const cost = sum(charges, c => c.cost);
  const unpriced = charges.filter(c => c.cost == null).length;
  const whMi = averageWhMi(trips);
  const fullMiles = fullBatteryMiles(trips, capacityKwh);
  const weekWh = weeks.map(week => averageWhMi(trips.filter(t => inWeek(t.day, week)))).filter((v): v is number => v != null);
  const kwh = sum(charges, c => c.kwh);
  const top = topCategory(charges);
  const health = batteryHealthSummary(capacity);
  const trend = buildCapacityTrend(capacity, trips).points;
  const { loss } = parked;
  const lossByDay = new Map(loss?.days.map(d => [d.day, d]));

  return (
    <>
      <QuestionCard tab="cost" index={0} answer={miles > 0 ? `${n1(cost / miles * 100)}¢` : '–'} unit={miles > 0 ? 'a mile' : undefined}
        line={`${usd(cost)} on charging since ${monthDay(first)}${unpriced ? `, ${unpriced} without a cost` : ''}`}>
        <MiniBars bars={weeks.map(week => ({ v: sum(charges.filter(c => inWeek(c.day, week)), c => c.cost), color: 'var(--ri-home)' }))} />
      </QuestionCard>

      <QuestionCard tab="efficiency" index={1} answer={fullMiles != null ? n0(fullMiles) : format(whMi) ?? '–'}
        unit={fullMiles != null ? 'mi' : whMi != null ? unitLabel : undefined}
        line={whMi == null ? 'Shows after a trip of 3 miles or more' : fullMiles != null ? `The way you drive, at ${format(whMi)} ${unitLabel}` : 'Your average use'}>
        <MiniLine values={weekWh} color="var(--ri-other)" />
      </QuestionCard>

      <QuestionCard tab="charging" index={2} answer={top ? `${n0(top.kwh / kwh * 100)}%` : '–'} unit={top ? CATEGORY_WHERE[top.category] : undefined}
        line={`${charges.length} ${charges.length === 1 ? 'charge' : 'charges'}, ${n0(kwh)} kWh`}>
        {top && <span className="ri-mini ri-mini-stack" aria-hidden="true">
          {byCategory(charges).filter(b => b.kwh > 0).map(b => (
            <span key={b.category} style={{ flexGrow: b.kwh }}><i style={{ background: CATEGORY_COLOR[b.category] }} />{CATEGORY_LABEL[b.category]}</span>
          ))}
        </span>}
      </QuestionCard>

      <QuestionCard tab="battery" index={3} answer={health ? n1(health.healthPct) : '–'} unit={health ? '% healthy' : undefined}
        line={!health ? 'The car has not reported its capacity yet'
          : health.lossKwh > 0.05 ? `${n1(health.lossKwh)} kWh below when you started` : 'No measurable wear'}>
        <MiniLine values={trend.map(p => p.rolling14Kwh)} color="var(--ri-acc)" />
      </QuestionCard>

      <QuestionCard tab="parked" index={4} answer={loss?.perDayPct != null ? n1(loss.perDayPct) : '–'} unit={loss?.perDayPct != null ? '% a day' : undefined}
        line={parked.loading ? 'Reading the last 30 days…' : parked.failed ? 'Parked time did not load'
          : !loss ? 'No long park in the last 30 days'
            : [loss.kwh != null ? `${n1(loss.kwh)} kWh` : `${n1(loss.lossPct)}%`, loss.costUsd != null ? `about ${usd(loss.costUsd)}` : null].filter(Boolean).join(', ') + ' in 30 days'}>
        {loss && <MiniBars bars={parked.days30.map(day => ({ v: lossByDay.get(day)?.lossPct ?? 0, color: 'var(--ri-office)' }))} />}
      </QuestionCard>

      <QuestionCard tab="lifetime" index={5} answer={n0(miles)} unit="mi" line={`${trips.length} ${trips.length === 1 ? 'trip' : 'trips'} since ${monthDay(first)}`}>
        <MiniBars bars={weeks.map(week => ({ v: sum(trips.filter(t => inWeek(t.day, week)), t => t.miles), color: 'var(--ri-other)' }))} />
      </QuestionCard>
    </>
  );
}
