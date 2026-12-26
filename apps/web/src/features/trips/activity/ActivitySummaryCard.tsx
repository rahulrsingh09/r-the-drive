import { formatAppDate } from '@panda/ui/lib/dateTime';
import type { useEfficiencyUnit } from '../../r-experience/efficiencyUnit';
import { CATEGORY_COLOR } from '../../charging/detail/ChargeDetailPane';
import { BarStrip } from './ActivityCharts';
import { n0, n1, usd, type ChargeSummary, type TripSummary } from './activityModel';

/** The numbers of the period with one small chart: trips, or charges with the Charges filter. */
export function ActivitySummaryCard({ summary, efficiency }: { summary: TripSummary | ChargeSummary; efficiency: ReturnType<typeof useEfficiencyUnit> }) {
  const dayTip = (day: string) => formatAppDate(new Date(`${day}T12:00:00Z`), { weekday: 'short', month: 'short', day: 'numeric', year: undefined });
  if (summary.kind === 'charges') {
    return (
      <section className="r-act-card r-act-sum" data-activity-summary="charges">
        <div className="r-act-sum-head">
          <div><p className="r-act-label">Charged</p><p className="r-act-big num">{n0(summary.kwh)}<small>kWh</small></p></div>
          <p className="r-act-label r-act-right">{summary.count} sessions</p>
        </div>
        <div className="r-act-sum-strip">
          <BarStrip
            label="Energy charged per day"
            bars={summary.perDay.map((day) => ({
              segments: [{ value: day.home, color: CATEGORY_COLOR.home }, { value: day.office, color: CATEGORY_COLOR.office }, { value: day.public, color: CATEGORY_COLOR.public }],
              tip: `${dayTip(day.day)}: ${n1(day.home + day.office + day.public)} kWh`,
            }))}
          />
        </div>
        <div className="r-act-sum-grid">
          <div><p className="r-act-label">Cost</p><p className="v num">{usd(summary.cost)}</p></div>
          <div><p className="r-act-label">At home</p><p className="v num">{n0(summary.homePercent)}<small>%</small></p></div>
          <div><p className="r-act-label">No cost yet</p><p className="v num">{summary.unpriced}</p></div>
        </div>
      </section>
    );
  }
  return (
    <section className="r-act-card r-act-sum" data-activity-summary="trips">
      <div className="r-act-sum-head">
        <div><p className="r-act-label">Driven</p><p className="r-act-big num">{n0(summary.miles)}<small>mi</small></p></div>
        <p className="r-act-label r-act-right">{summary.count} trips<br />{summary.days.length} days</p>
      </div>
      <div className="r-act-sum-strip">
        <BarStrip
          label="Trip miles per day"
          bars={summary.perDay.map((day) => ({ segments: [{ value: day.miles, color: CATEGORY_COLOR.home }], tip: `${dayTip(day.day)}: ${n1(day.miles)} mi` }))}
        />
      </div>
      <div className="r-act-sum-grid">
        <div><p className="r-act-label">Efficiency</p><p className="v num">{efficiency.format(summary.whPerMile) ?? '–'} <small>{efficiency.label}</small></p></div>
        <div><p className="r-act-label">Avg trip</p><p className="v num">{summary.averageMiles != null ? n1(summary.averageMiles) : '–'} <small>mi</small></p></div>
        <div><p className="r-act-label">Drive time</p><p className="v num">{n0(summary.driveHours)} <small>h</small></p></div>
      </div>
    </section>
  );
}
