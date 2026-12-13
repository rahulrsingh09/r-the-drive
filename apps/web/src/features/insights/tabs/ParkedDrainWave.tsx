import React from 'react';
import { Check, Copy } from 'lucide-react';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import type { IdleDrainEvent, IdleDrainSocPoint } from '@panda/types';
import { CountUp, DataTable } from '../chartKit';
import { Kpi } from '../controls';
import { addDays, monthDay, n0, n1, n2, sum, weekdayMonthDay, type DayKey, type TripRow } from '../insightsModel';
import {
  formatDurationMinutes,
  formatParkedLocationLabel,
  formatTempReading,
  idleDrainEventLabel,
  type ParkedDaySummary,
  type ParkedLocationCategory,
  type ParkedTimelineSummary,
} from '../parkedDiagnostics';
import {
  buildBatteryDropChart,
  buildFactualSummarySentence,
  buildParkedCausePills,
  computeHomeAwayRates,
  countAttributionDays,
  drainTierColor,
  DROP_CHART_H,
  DROP_CHART_W,
  type DayParkedEnergy,
} from '../parkedWaveModel';

export interface ParkedDrainWaveProps {
  days30: readonly DayKey[];
  today: DayKey;
  summaries: ReadonlyMap<DayKey, ParkedDaySummary>;
  activeDay: DayKey | null;
  onSelectDay: (day: DayKey) => void;
  selectedSummary: ParkedDaySummary | null;
  dayBounds: { minStart: number; maxEnd: number } | null;
  parkedTimeline: ParkedTimelineSummary | null;
  dayEvents: readonly IdleDrainEvent[];
  socPoints?: readonly IdleDrainSocPoint[];
  dayEnergy: DayParkedEnergy | null;
  locationCategory: ParkedLocationCategory;
  trips: readonly Pick<TripRow, 'end' | 'toCategory'>[];
  usableKwh: number | null;
  currentSoc: number | null;
  fahrenheit: boolean;
  copiedDay: string | null;
  onCopyReport: () => void;
}

type FooterPanel = 'events' | 'table' | 'airport' | null;

export function ParkedDrainWave(props: ParkedDrainWaveProps) {
  const {
    days30, today, summaries, activeDay, onSelectDay, selectedSummary, dayBounds,
    parkedTimeline, dayEvents, socPoints = [], dayEnergy, locationCategory, trips,
    usableKwh, currentSoc, fahrenheit, copiedDay, onCopyReport,
  } = props;

  const [windowDays, setWindowDays] = React.useState<14 | 30>(30);
  const [focusCauseId, setFocusCauseId] = React.useState<string | null>(null);
  const [openPanel, setOpenPanel] = React.useState<FooterPanel>(null);
  const [airportDays, setAirportDays] = React.useState(7);
  const [airportLoc, setAirportLoc] = React.useState<'home' | 'away'>('home');
  const [scrubIdx, setScrubIdx] = React.useState<number | null>(null);

  React.useEffect(() => {
    setFocusCauseId(null);
    setScrubIdx(null);
    setOpenPanel((cur) => (cur === 'events' ? null : cur));
  }, [activeDay]);

  const visibleDays = React.useMemo(() => {
    if (windowDays === 30) return [...days30];
    const cutoff = addDays(today, -13);
    return days30.filter((d) => d >= cutoff);
  }, [days30, today, windowDays]);

  const drainDays = React.useMemo(() => visibleDays.filter((d) => summaries.has(d)), [visibleDays, summaries]);
  const parkedHours = sum(drainDays, (d) => summaries.get(d)!.hours);
  const parkedLoss = sum(drainDays, (d) => summaries.get(d)!.loss);
  const perDay = parkedHours > 0 ? parkedLoss / (parkedHours / 24) : null;
  const maxLoss = Math.max(1.8, ...drainDays.map((d) => summaries.get(d)!.loss));

  const causePills = React.useMemo(() => (
    selectedSummary
      ? buildParkedCausePills(selectedSummary, parkedTimeline, dayEvents, dayEnergy, usableKwh, fahrenheit)
      : []
  ), [selectedSummary, parkedTimeline, dayEvents, dayEnergy, usableKwh, fahrenheit]);

  const hasUnattributed = causePills.some((p) => p.id === 'unattributed');

  const chart = React.useMemo(() => {
    if (!selectedSummary || !dayBounds) return null;
    return buildBatteryDropChart(
      selectedSummary,
      parkedTimeline,
      dayEvents,
      socPoints,
      dayBounds.minStart,
      dayBounds.maxEnd,
      hasUnattributed,
    );
  }, [selectedSummary, parkedTimeline, dayEvents, socPoints, dayBounds, hasUnattributed]);

  const summarySentence = React.useMemo(() => (
    selectedSummary ? buildFactualSummarySentence(selectedSummary, parkedTimeline, causePills, dayEnergy) : ''
  ), [selectedSummary, parkedTimeline, causePills, dayEnergy]);

  const rates = React.useMemo(
    () => computeHomeAwayRates(days30, summaries, trips, perDay),
    [days30, summaries, trips, perDay],
  );
  const attrCounts = React.useMemo(
    () => countAttributionDays(drainDays, summaries),
    [drainDays, summaries],
  );

  const selectedColor = selectedSummary ? drainTierColor(selectedSummary.loss) : 'var(--ri-other)';
  const scrubSample = chart && scrubIdx != null ? chart.points[scrubIdx] ?? null : null;
  const focusedPill = causePills.find((p) => p.id === focusCauseId) ?? null;

  const linePath = chart
    ? chart.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('')
    : '';
  const areaPath = chart && linePath
    ? `${linePath}L${chart.plotRight},${chart.plotBottom}L${chart.plotLeft},${chart.plotBottom}Z`
    : '';
  const gradId = selectedSummary && selectedSummary.loss >= 1.5
    ? 'ri-sw-grad-bad'
    : selectedSummary && selectedSummary.loss >= 1.0
      ? 'ri-sw-grad-warn'
      : 'ri-sw-grad-calm';

  const handleScrub = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!chart || !chart.points.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const xSvg = ((event.clientX - rect.left) / Math.max(1, rect.width)) * DROP_CHART_W;
    const frac = Math.max(0, Math.min(1, (xSvg - chart.plotLeft) / Math.max(1, chart.plotRight - chart.plotLeft)));
    setScrubIdx(Math.min(chart.points.length - 1, Math.round(frac * (chart.points.length - 1))));
  };

  const togglePanel = (panel: Exclude<FooterPanel, null>) => {
    setOpenPanel((cur) => (cur === panel ? null : panel));
  };

  const kwhTotal = sum(causePills, (p) => p.kwh ?? 0);
  const kwhPills = causePills.filter((p) => (p.kwh ?? 0) > 0);
  const statusTag = selectedSummary ? (selectedSummary.loss >= 1.5 ? 'High drain day' : selectedSummary.loss >= 1.0 ? 'Moderate drain' : 'Healthy sleep') : '';
  const sleepPct = selectedSummary ? (selectedSummary.sleepPct ?? parkedTimeline?.sleepPct) : null;
  const startSoc = currentSoc ?? selectedSummary?.socEnd ?? 70;
  const estRate = airportLoc === 'home' ? rates.homeRate : rates.awayRate;
  const returnSoc = Math.max(0, Math.round(startSoc - estRate * airportDays));
  const firstPt = chart?.points[0] ?? null;
  const lastPt = chart?.points[chart.points.length - 1] ?? null;

  const primaryLoss = selectedSummary ? (selectedSummary.primaryLoss ?? selectedSummary.loss) : 0;
  const primaryHours = selectedSummary ? (selectedSummary.primaryHours > 0 ? selectedSummary.primaryHours : selectedSummary.hours) : 0;
  const firstFocusedBandId = chart?.bands.find((b) => b.causeId === focusCauseId)?.id ?? null;

  return (
    <section className="ri-card ri-pad ri-rise ri-wide" style={{ '--i': 1 } as React.CSSProperties} aria-label="Parked loss, last 30 days">
      {/* 1. Header + Minimal Green/Yellow/Red Stem Selector */}
      <div className="ri-sw-head">
        <div className="ri-sw-kpi">
          <Kpi label={`Parked loss · last ${windowDays} days`} aside={<>{n0(parkedHours / 24)} days parked ({attrCounts.withTriggers} with activity · {attrCounts.unattributedOrQuiet} quiet)<br />{n1(parkedLoss)}% lost in total</>}>
            {perDay == null ? <span className="ri-muted">–</span> : <><CountUp value={perDay} decimals={2} /><small>% / day</small></>}
          </Kpi>
          <div className="ri-sw-win" role="group" aria-label="Parked window">
            <button type="button" aria-pressed={windowDays === 14} onClick={() => setWindowDays(14)}>14d</button>
            <button type="button" aria-pressed={windowDays === 30} onClick={() => setWindowDays(30)}>30d</button>
          </div>
        </div>

        <div className="ri-sw-stems-wrap">
          <div className="ri-sw-stems" role="group" aria-label="Select parked day">
            {visibleDays.map((d) => {
              const day = summaries.get(d);
              const isSelected = d === activeDay;
              const label = day
                ? `${weekdayMonthDay(d)}, ${n1(day.loss)} percent lost over ${n0(day.hours)} hours parked`
                : `${weekdayMonthDay(d)}, no long park`;
              if (!day) {
                return (
                  <button key={d} type="button" disabled className="ri-sw-stem is-empty" aria-label={label} title={label}>
                    <span className="ri-sw-dot" />
                    <span className="ri-sw-line" />
                  </button>
                );
              }
              const hPx = Math.max(7, Math.round((day.loss / maxLoss) * 32));
              return (
                <button
                  key={d}
                  type="button"
                  className={`ri-sw-stem${isSelected ? ' is-selected' : ''}`}
                  aria-pressed={isSelected}
                  aria-label={label}
                  title={label}
                  onClick={() => onSelectDay(d)}
                >
                  <span className="ri-sw-dot" style={{ background: drainTierColor(day.loss) }} />
                  <span className="ri-sw-line" style={{ height: `${hPx}px` }} />
                </button>
              );
            })}
          </div>
          {visibleDays.length > 0 && (
            <div className="ri-sw-stem-axis ri-num">
              <span>{monthDay(visibleDays[0]!)}</span>
              <span>Today</span>
            </div>
          )}
        </div>
      </div>

      {selectedSummary && chart ? (
        <>
          {/* 2. Option A: Literal Battery % Line with Shaded Cause Bands */}
          <div className="ri-sw-canvas" data-parked-detail={selectedSummary.day}>
            <div className="ri-sw-top">
              <div className="ri-sw-title">
                <span className="ri-sw-pip" style={{ background: selectedColor }} />
                <b>{weekdayMonthDay(selectedSummary.day)}</b>
                <span className="ri-muted ri-small">
                  {statusTag}
                  {locationCategory ? ` · ${formatParkedLocationLabel(locationCategory)}` : ''}
                  {selectedSummary.periodCount > 1 ? ` · ${selectedSummary.periodCount} parks (showing largest)` : ''}
                </span>
              </div>
              <div className="ri-sw-readout ri-num">
                {scrubSample
                  ? <><b className="ri-t1">{scrubSample.clockLabel}</b> · <b className="ri-t1">{n1(scrubSample.soc)}%</b> · {scrubSample.stateLabel}</>
                  : `${n1(chart.startSoc)}% → ${n1(chart.endSoc)}% (${n1(primaryLoss)}% · ${n0(primaryHours)} h)`}
              </div>
            </div>

            <div className="ri-sw-svgbox">
              <svg
                viewBox={`0 0 ${DROP_CHART_W} ${DROP_CHART_H}`}
                role="img"
                aria-label={`Battery percentage while parked from ${n1(chart.startSoc)}% to ${n1(chart.endSoc)}% with shaded cause bands`}
                onPointerMove={handleScrub}
                onPointerDown={handleScrub}
                onPointerLeave={() => setScrubIdx(null)}
              >
                <defs>
                  <linearGradient id="ri-sw-grad-calm" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--ri-other)" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="var(--ri-other)" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="ri-sw-grad-warn" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--ri-acc)" stopOpacity="0.26" />
                    <stop offset="100%" stopColor="var(--ri-acc)" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="ri-sw-grad-bad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--ri-bad)" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="var(--ri-bad)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* Horizontal Y-axis gridlines & Battery % ticks */}
                {chart.yTicks.map((tk) => (
                  <g key={tk.label + tk.y}>
                    <line x1={chart.plotLeft} x2={chart.plotRight} y1={tk.y} y2={tk.y} stroke="var(--ri-line)" strokeWidth="1" />
                    <text x={chart.plotLeft - 8} y={tk.y + 4} textAnchor="end" className="ri-sw-ytick">{tk.label}</text>
                  </g>
                ))}

                {/* Shaded Vertical Cause Bands */}
                {chart.bands.map((band) => {
                  const sel = focusCauseId === band.causeId;
                  const dimmed = focusCauseId != null && !sel;
                  const anchor = band.cx > 610 ? 'end' : band.cx < 190 ? 'start' : 'middle';
                  return (
                    <g
                      key={band.id}
                      style={{ cursor: 'pointer' }}
                      opacity={dimmed ? 0.25 : 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusCauseId((cur) => (cur === band.causeId ? null : band.causeId));
                      }}
                    >
                      <rect
                        x={band.x1}
                        y={chart.plotTop}
                        width={Math.max(4, band.x2 - band.x1)}
                        height={chart.plotBottom - chart.plotTop}
                        fill={band.color}
                        fillOpacity={sel ? 0.28 : 0.14}
                        rx="3"
                      />
                      <line x1={band.cx} x2={band.cx} y1={chart.plotTop} y2={chart.plotBottom} stroke={band.color} strokeOpacity={sel ? 0.85 : 0.45} strokeWidth={sel ? 1.5 : 1} strokeDasharray="3 3" />
                      <circle cx={band.cx} cy={chart.plotTop} r={sel ? 5 : 4} fill={band.color} stroke="var(--ri-s1)" strokeWidth="1.5" />
                      {sel && band.id === firstFocusedBandId && (
                        <text x={band.cx} y={13} textAnchor={anchor} className="ri-sw-bandlab">{band.label}</text>
                      )}
                    </g>
                  );
                })}

                {/* Battery % Area & Line */}
                {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={selectedColor}
                    strokeWidth="2.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* Start & End Battery % Anchor Dots */}
                {firstPt && <circle cx={firstPt.x} cy={firstPt.y} r="4" fill={selectedColor} stroke="var(--ri-s1)" strokeWidth="2" />}
                {lastPt && <circle cx={lastPt.x} cy={lastPt.y} r="4.5" fill={selectedColor} stroke="var(--ri-s1)" strokeWidth="2" />}

                {/* Interactive Scrub Cursor */}
                {scrubSample && (
                  <>
                    <line x1={scrubSample.x} x2={scrubSample.x} y1={chart.plotTop} y2={chart.plotBottom} stroke="var(--ri-t3)" strokeWidth="1" />
                    <circle cx={scrubSample.x} cy={scrubSample.y} r="5.5" fill={scrubSample.color} stroke="var(--ri-s1)" strokeWidth="2" />
                  </>
                )}

                {/* X-axis Time Labels */}
                <text x={chart.plotLeft} y={DROP_CHART_H - 6} textAnchor="start" className="ri-sw-xtick">{chart.startLabel}</text>
                <text x={(chart.plotLeft + chart.plotRight) / 2} y={DROP_CHART_H - 6} textAnchor="middle" className="ri-sw-xtick">{chart.midLabel}</text>
                <text x={chart.plotRight} y={DROP_CHART_H - 6} textAnchor="end" className="ri-sw-xtick">{chart.endLabel}</text>
              </svg>
            </div>
          </div>

          {/* 3. Cause Split Bar + Clickable Pills (no repeated numbers) */}
          <div className="ri-sw-explain">
            {causePills.length === 0 && (
              <p className="ri-sw-sentence" data-parked-normal="">{summarySentence}</p>
            )}
            {kwhTotal > 0 && kwhPills.length > 0 && (
              <div className="ri-sw-splitbar" role="img" aria-label={kwhPills.map((p) => `${p.label} ${n1(p.kwh!)} kWh`).join(', ')}>
                {kwhPills.map((p) => (
                  <div
                    key={p.id}
                    style={{ width: `${(p.kwh! / kwhTotal) * 100}%`, background: p.color }}
                    data-tip={`${p.label}\n${n1(p.kwh!)} kWh`}
                  />
                ))}
              </div>
            )}
            {causePills.length > 0 && (
              <div className="ri-sw-pills" role="group" aria-label="Drain causes">
                {causePills.map((pill) => {
                  const sel = focusCauseId === pill.id;
                  const unattr = pill.id === 'unattributed';
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      className={`ri-sw-pill${sel ? ' is-active' : ''}${unattr ? ' is-unattributed' : ''}`}
                      aria-pressed={sel}
                      onClick={() => setFocusCauseId((cur) => (cur === pill.id ? null : pill.id))}
                    >
                      <i className="ri-sw-pdot" style={{ background: pill.color }} />
                      <span>{pill.label}</span>
                      {pill.kwh != null && (
                        <span className="ri-muted ri-num">
                          {n1(pill.kwh)} kWh{pill.sharePct != null ? ` (${pill.sharePct}%)` : ''}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {focusedPill && <p className="ri-note"><b>{focusedPill.timeLabel}:</b> {focusedPill.detail}</p>}
          </div>

          {/* 4. Single-Line Compact Status Strip (zero 3-row box clutter) */}
          <div className="ri-sw-strip ri-num">
            {sleepPct != null && sleepPct > 0 && (
              <span><b>{sleepPct}%</b> asleep{selectedSummary.wakeCount != null ? ` (${selectedSummary.wakeCount} ${selectedSummary.wakeCount === 1 ? 'wake' : 'wakes'})` : ''}</span>
            )}
            {selectedSummary.rangeStartMi != null && selectedSummary.rangeEndMi != null && (
              <span><b>{selectedSummary.rangeStartMi === selectedSummary.rangeEndMi ? '0 mi' : `−${n0(Math.max(0, selectedSummary.rangeStartMi - selectedSummary.rangeEndMi))} mi`}</b> ({n0(selectedSummary.rangeStartMi)}→{n0(selectedSummary.rangeEndMi)})</span>
            )}
            {(selectedSummary.avgOutsideTempC != null || selectedSummary.avgCabinTempC != null) && (
              <span>
                {selectedSummary.avgOutsideTempC != null
                  ? formatTempReading(selectedSummary.avgOutsideTempC, fahrenheit)
                  : `Cabin ${formatTempReading(selectedSummary.avgCabinTempC!, fahrenheit)}`}
                {selectedSummary.avgOutsideTempC != null && selectedSummary.avgOutsideTempC < 0 && ' · Below freezing · extra thermal draw'}
              </span>
            )}
            <span>
              {selectedSummary.openClosureDetected === true
                ? 'Open door/hatch'
                : selectedSummary.doorsUnlocked === true
                  ? 'Doors unlocked'
                  : 'Doors locked'}
            </span>
            <span>
              {selectedSummary.twelveVoltAttention === true
                ? '12V attention'
                : selectedSummary.twelveVoltAttention === false
                  ? '12V healthy'
                  : '12V –'}
            </span>
          </div>

          {/* 5. Quiet Footer Bar for Secondary Views */}
          <div className="ri-sw-footer">
            <div className="ri-sw-fbar">
              <div className="ri-sw-flinks">
                <button type="button" className="ri-tablelink" aria-expanded={openPanel === 'events'} onClick={() => togglePanel('events')}>
                  Activity log{dayEvents.length > 0 ? ` (${dayEvents.length})` : ''}
                </button>
                <button type="button" className="ri-tablelink" aria-expanded={openPanel === 'table'} onClick={() => togglePanel('table')}>
                  30-day table
                </button>
                <button type="button" className="ri-tablelink" aria-expanded={openPanel === 'airport'} onClick={() => togglePanel('airport')}>
                  Trip estimator
                </button>
              </div>
              <button type="button" className="ri-copybtn" onClick={onCopyReport} data-copy-service-report>
                {copiedDay === selectedSummary.day ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedDay === selectedSummary.day ? 'Copied' : 'Copy report'}
              </button>
            </div>

            {openPanel === 'events' && (
              <div className="ri-sw-drawer">
                {dayEvents.length > 0 ? (
                  <ul className="ri-park-log-list" aria-label="What happened while parked">
                    {dayEvents.map((ev, idx) => (
                      <li key={`${ev.category}-${idx}`} className="ri-park-log-item">
                        <span className="ri-park-log-time">{formatAppTime(ev.started_at)} – {formatAppTime(ev.ended_at)} · {idleDrainEventLabel(ev)}</span>
                        <span className="ri-park-log-meta">
                          {formatDurationMinutes(ev.duration_minutes)}
                          {ev.cabin_temp_start_c != null && ev.cabin_temp_end_c != null ? ` · cabin ${formatTempReading(ev.cabin_temp_start_c, fahrenheit)} → ${formatTempReading(ev.cabin_temp_end_c, fahrenheit)}` : ''}
                          {ev.soc_delta_pct != null && Math.abs(ev.soc_delta_pct) >= 0.05 ? ` · −${n1(Math.max(0, ev.soc_delta_pct))}% SoC` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="ri-note">No climate, Gear Guard, OTA, or open-closure intervals recorded for this day.</p>}
              </div>
            )}

            {openPanel === 'table' && (
              <div className="ri-sw-drawer">
                <DataTable
                  caption="Parked loss per day"
                  head={['Day', 'Parked', 'Lost', 'Per day']}
                  rows={[...drainDays].reverse().map((d) => {
                    const day = summaries.get(d)!;
                    return [weekdayMonthDay(d), `${n0(day.hours)} h`, `${n1(day.loss)}%`, `${n2(day.loss / (day.hours / 24))}%`];
                  })}
                />
              </div>
            )}

            {openPanel === 'airport' && (
              <div className="ri-sw-drawer">
                <div className="ri-sw-airrow">
                  <span className="ri-num"><b>{airportDays} {airportDays === 1 ? 'day' : 'days'}</b></span>
                  <input type="range" min={1} max={14} value={airportDays} aria-label="Days parked" onChange={(e) => setAirportDays(Number(e.target.value))} />
                  <div className="ri-sw-win" role="group" aria-label="Location">
                    <button type="button" aria-pressed={airportLoc === 'home'} onClick={() => setAirportLoc('home')}>Home</button>
                    <button type="button" aria-pressed={airportLoc === 'away'} onClick={() => setAirportLoc('away')}>Away</button>
                  </div>
                </div>
                <p className="ri-note ri-num">Starting at <b>{n0(startSoc)}%</b> → estimated <b>~{returnSoc}%</b> after {airportDays} {airportDays === 1 ? 'day' : 'days'} ({n2(estRate)}%/day avg).</p>
              </div>
            )}
          </div>
        </>
      ) : (
        <p className="ri-empty">No parked periods of 3 hours or more in this window yet.</p>
      )}
    </section>
  );
}
