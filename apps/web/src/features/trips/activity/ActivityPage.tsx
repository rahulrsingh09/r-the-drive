import React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChevronDown, X, Zap } from 'lucide-react';
import { useResolvedVehicleSelection } from '@panda/hooks';
import { Button, Skeleton } from '@panda/ui/primitives';
import { formatAppDate } from '@panda/ui/lib/dateTime';
import { AppLayout } from '../../../components/layout/AppLayout';
import { NoVehicleState } from '../../../components/layout/NoVehicleState';
import { RMissedDriveBanner } from '../../r-experience/RMissedDrives';
import { RPageActions, RScrollArea, useHidePageActions } from '../../r-experience/RAppLayout';
import { useEfficiencyUnit } from '../../r-experience/efficiencyUnit';
import { ChargeDetailPane } from '../../charging/detail/ChargeDetailPane';
import { RoadTripDetailPane } from '../detail/RoadTripDetailPane';
import { TripDetailPane } from '../detail/TripDetailPane';
import {
  activityFeed, detailOrder, groupByDay, n0, n1, shiftDay, shortPlace,
  summarize, type ActivityData, type ActivityEvent, type ActivityFilter, type ActivityItem, type ActivityPeriod, type ChargeSummary,
  type DayGroup, type FeedOptions, type TripSummary,
} from './activityModel';
import type { ActivityRoadTrip } from './activityModel';
import { ActivitySummaryCard } from './ActivitySummaryCard';
import { ActivityListItem, type ActivityItemSelection } from './ActivityListItem';
import { ActivitySearchBar, matchesActivityQuery } from './ActivitySearchBar';
import { DayRhythmBar, DayRhythmStrip } from './DayRhythmStrip';
import { dayCounts, daySentence, type DayNames } from './daySummaryModel';
import { redactPlaceName, redactTripTitle, usePrivacyMode } from '../../privacy/privacyMode';
import { RoadTripDrawer, type DrawerMode } from './RoadTripDrawer';
import { searchFilter, searchPeriod, withFilter, withoutRoadTrip, withPeriod, type ActivitySearch } from './activitySearch';
import { DetailHeader, type DetailPosition } from './DetailHeader';
import { Segmented } from './Segmented';
import { useActivityData } from './useActivityData';
import './activity.css';

export type ActivitySelection = ActivityItemSelection;

const WIDE_QUERY = '(min-width: 960px)';

function useWide() {
  const [wide, setWide] = React.useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches);
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return wide;
}

/** Days on the page before "Show earlier days", and how many each tap adds. */
const DAYS_AT_A_TIME = 14;

/*
 * The app shell remounts the page on every URL change. These values keep the list position, the
 * open days, expanded Road Trip accordions, and mobile drawer state where the owner left them.
 */
const listMemory = {
  key: '',
  scrollTop: 0,
  shownDays: DAYS_AT_A_TIME,
  openDays: new Set<string>(),
  expandedIds: new Set<string>(),
  drawerRoadTripId: '',
  drawerMode: 'open' as DrawerMode,
};

/** Activity route content: vehicle gating, then the Activity page. */
export function ActivityContent({ selection, search }: { selection: ActivitySelection; search: ActivitySearch }) {
  const { authReady, effectiveVehicleId, vehicles, vehicleSelectionReady } = useResolvedVehicleSelection();
  const role = vehicles?.find((vehicle) => vehicle.id === effectiveVehicleId)?.membership_role ?? '';
  return (
    <AppLayout activeKey="activity">
      {!authReady || !vehicleSelectionReady ? (
        <div className="p-4 text-xs text-fg-tertiary" aria-busy="true">Loading...</div>
      ) : !effectiveVehicleId ? (
        <NoVehicleState title="No vehicle selected" description="Connect your Rivian account to see your trips and charges." />
      ) : (
        <ActivityPage vehicleId={effectiveVehicleId} selection={selection} search={search} canManage={role === 'owner' || role === 'manager'} />
      )}
    </AppLayout>
  );
}

export function ActivityPage({ vehicleId, selection, search, canManage }: {
  vehicleId: string; selection: ActivitySelection; search: ActivitySearch; canManage: boolean;
}) {
  const navigate = useNavigate();
  const wide = useWide();
  const filter = searchFilter(search);
  const period = searchPeriod(search);
  const place = search.place ?? null;
  const activity = useActivityData(vehicleId, period);
  const [query, setQuery] = React.useState('');
  const options: FeedOptions = { filter, period, place, today: activity.today };
  const rawItems = React.useMemo(() => activityFeed(activity.data, options), [activity.data, filter, period, place, activity.today]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = React.useMemo(() => (query.trim() ? rawItems.filter((item) => matchesActivityQuery(item, query)) : rawItems), [rawItems, query]);
  const order = React.useMemo(() => detailOrder(items), [items]);
  const roadTripSelection: ActivitySelection = selection == null && search.rt ? { kind: 'road_trip', id: search.rt } : null;
  const explicitSelection = selection ?? roadTripSelection;
  const selected: ActivitySelection = explicitSelection;
  const memoryKey = JSON.stringify([filter, period, place]);

  const goBack = () => navigate({ to: '/trips', search: withoutRoadTrip(search) });
  const handleSplitRoadTrip = (id: string) => {
    activity.roadTripControls.split(id);
    if (search.rt === id) {
      navigate({ to: '/trips', search: withoutRoadTrip(search) });
    }
  };
  const selectedRoadTrip = selected?.kind === 'road_trip'
    ? (activity.data.roadTrips ?? []).find((rt) => rt.id === selected.id) ?? null
    : null;
  const parentRoadTrip = selected && selected.kind !== 'road_trip'
    ? (activity.data.roadTrips ?? []).find((rt) => rt.memberIds.includes(selected.id)) ?? null
    : null;
  const activeRoadTrip = selectedRoadTrip ?? parentRoadTrip;

  const [drawerMode, setDrawerMode] = React.useState<DrawerMode>(() => {
    if (activeRoadTrip && listMemory.drawerRoadTripId === activeRoadTrip.id) return listMemory.drawerMode;
    return 'open';
  });
  React.useEffect(() => {
    if (!activeRoadTrip) return;
    if (listMemory.drawerRoadTripId !== activeRoadTrip.id) {
      listMemory.drawerRoadTripId = activeRoadTrip.id;
      listMemory.drawerMode = 'open';
      setDrawerMode('open');
    } else {
      setDrawerMode(listMemory.drawerMode);
    }
  }, [activeRoadTrip?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const updateDrawerMode = React.useCallback((next: DrawerMode) => {
    if (activeRoadTrip) listMemory.drawerRoadTripId = activeRoadTrip.id;
    listMemory.drawerMode = next;
    setDrawerMode(next);
  }, [activeRoadTrip]);

  const header = selected ? (
    <DetailHeader
      kind={selected.kind}
      position={positionOf(order, selected)}
      search={search}
      parentRoadTrip={parentRoadTrip}
      onBack={goBack}
    />
  ) : null;
  const detail = selected ? (
    selected.kind === 'road_trip' ? (
      selectedRoadTrip ? (
        <RoadTripDetailPane
          key={selectedRoadTrip.id}
          roadTrip={selectedRoadTrip}
          today={activity.today}
          search={search}
          header={header}
          onRename={activity.roadTripControls.rename}
          onSplit={handleSplitRoadTrip}
        />
      ) : activity.loading ? (
        <div className="r-act-detail" data-road-trip-detail="loading">
          {header}
          <div className="r-act-dbody" aria-busy="true">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="mt-4 h-10 w-2/3" />
          </div>
        </div>
      ) : (
        <div className="r-act-detail" data-road-trip-detail="missing">
          {header}
          <div className="r-act-card pad"><p>This road trip was split or is not in the selected period.</p></div>
        </div>
      )
    ) : selected.kind === 'trip' ? (
      <TripDetailPane key={selected.id} tripId={selected.id} vehicleId={vehicleId} routePreview={activity.routes.get(selected.id) ?? null} allTrips={activity.data.trips} header={header} />
    ) : (
      <ChargeDetailPane key={selected.id} sessionId={selected.id} vehicleId={vehicleId} canManage={canManage} charges={activity.data.charges} header={header} />
    )
  ) : null;

  if (explicitSelection) {
    return (
      <div
        className={`r-act r-act-detail-page${!wide && activeRoadTrip ? ' has-rt-drawer' : ''}`}
        data-activity-detail-page
        data-detail-kind={explicitSelection.kind}
      >
        <HidePageActions />
        {detail}
        {!wide && activeRoadTrip ? (
          <RoadTripDrawer
            roadTrip={activeRoadTrip}
            selected={selected}
            search={search}
            mode={drawerMode}
            onModeChange={updateDrawerMode}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="r-act r-act-single r-act-page" data-activity-list-page>
      <ActivityList
        banner={<RMissedDriveBanner vehicleId={vehicleId} />}
        data={activity.data}
        items={items}
        options={options}
        search={search}
        selected={selected}
        query={query}
        onQueryChange={setQuery}
        loading={activity.loading}
        error={activity.error}
        onRetry={activity.retry}
        memoryKey={memoryKey}
        wide={wide}
      />
    </div>
  );
}

/** The phone detail page has its own back row, so the page's own menu row does not show above it. */
function HidePageActions() {
  useHidePageActions();
  return null;
}

function positionOf(order: ActivityEvent[], selected: NonNullable<ActivitySelection>): DetailPosition | null {
  const index = order.findIndex((item) => item.kind === selected.kind && item.id === selected.id);
  if (index < 0) return null;
  return { index, total: order.length, newer: order[index - 1] ?? null, older: order[index + 1] ?? null };
}

function ActivityList({ banner, data, items, options, search, selected, query, onQueryChange, loading, error, onRetry, memoryKey, wide }: {
  banner?: React.ReactNode;
  data: ActivityData; items: ActivityItem[]; options: FeedOptions; search: ActivitySearch; selected: ActivitySelection;
  query: string; onQueryChange: (value: string) => void;
  loading: boolean; error: boolean; onRetry: () => void; memoryKey: string; wide: boolean;
}) {
  const navigate = useNavigate();
  const efficiency = useEfficiencyUnit();
  const areaRef = React.useRef<HTMLDivElement>(null);
  const groups = React.useMemo(() => groupByDay(items), [items]);
  const summary = summarize(data, options);
  const setFilter = (value: string) => navigate({ to: '/trips', search: withFilter(search, value as ActivityFilter) });
  const setPeriod = (value: string) => navigate({ to: '/trips', search: withPeriod(search, value as ActivityPeriod) });
  const ready = !loading && !error;

  React.useLayoutEffect(() => {
    if (!ready) return;
    if (listMemory.key === memoryKey) {
      if (areaRef.current && listMemory.scrollTop > 0) areaRef.current.scrollTop = listMemory.scrollTop;
    } else {
      listMemory.shownDays = DAYS_AT_A_TIME;
      listMemory.openDays.clear();
      if (areaRef.current) areaRef.current.scrollTop = 0;
    }
    listMemory.scrollTop = 0;
    listMemory.key = memoryKey;
  }, [memoryKey, ready]);

  return (
    <>
      <header className="r-act-head">
        <div className="r-act-top">
          <div>
            <h1>Activity</h1>
            <p className="r-act-sub num" data-activity-total>{ready ? totalLine(summary) : '\u00a0'}</p>
          </div>
          <RPageActions />
        </div>
        <div className="r-act-filters" role="group" aria-label="Filter activity">
          <Segmented
            label="Show"
            value={options.place ? null : options.filter}
            options={[{ value: 'all', label: 'All' }, { value: 'trips', label: 'Trips' }, { value: 'charges', label: 'Charges' }]}
            onChange={(value) => setFilter(value)}
          />
          <span className="r-act-period">
            <span className="r-act-period-label" aria-hidden="true">
              {options.period === '7' ? '7 days' : options.period === '30' ? '30 days' : 'All time'}
            </span>
            <ChevronDown aria-hidden="true" />
            <select aria-label="Period" value={options.period} onChange={(event) => setPeriod(event.target.value)} data-activity-period>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="all">All time</option>
            </select>
          </span>
          <ActivitySearchBar query={query} onChange={onQueryChange} />
        </div>
      </header>
      <RScrollArea ref={areaRef} label="Activity">
        {banner}
        {options.place ? (
          <div className="r-act-pillrow">
            <button type="button" className="r-act-fchip" aria-label="Show all activity" onClick={() => navigate({ to: '/trips', search: withFilter(search, 'all') })}>
              {shortPlace(options.place)}<X aria-hidden="true" />
            </button>
            <span className="muted">Charges at this place</span>
          </div>
        ) : null}
        {loading ? (
          <div aria-busy="true"><Skeleton className="h-48 w-full rounded-2xl" /><Skeleton className="mt-4 h-64 w-full rounded-2xl" /></div>
        ) : error ? (
          <div className="r-act-card r-act-empty">
            <p>Activity did not load.</p>
            <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={onRetry}>Try again</Button>
          </div>
        ) : (
          <>
            <ActivitySummaryCard summary={summary} efficiency={efficiency} />
            {groups.length ? (
              <DayList key={memoryKey} groups={groups} data={data} options={options} search={search} selected={selected} wide={wide}
                searching={Boolean(query.trim())} remembered={listMemory.key === memoryKey}
                onSelect={() => { listMemory.scrollTop = areaRef.current?.scrollTop ?? 0; }} />
            ) : <div className="r-act-card r-act-empty">{query.trim() ? 'Nothing matches your search.' : 'Nothing in this period.'}</div>}
            <div style={{ height: 24 }} />
          </>
        )}
      </RScrollArea>
    </>
  );
}

function totalLine(summary: TripSummary | ChargeSummary) {
  return summary.kind === 'charges'
    ? `${n0(summary.kwh)} kWh · ${summary.count} ${summary.count === 1 ? 'charge' : 'charges'}`
    : `${n0(summary.miles)} mi · ${summary.count} ${summary.count === 1 ? 'trip' : 'trips'}`;
}

/** Days as one line each. Phones open a day in place; wide windows show it in a panel beside the list. */
function DayList({ groups, data, options, search, selected, wide, searching, remembered, onSelect }: {
  groups: DayGroup[]; data: ActivityData; options: FeedOptions; search: ActivitySearch; selected: ActivitySelection;
  wide: boolean; searching: boolean; remembered: boolean; onSelect: () => void;
}) {
  const redacted = usePrivacyMode();
  const names = React.useMemo<DayNames>(() => ({
    tripPlace: (name) => redactPlaceName(shortPlace(name), { kind: 'trip' }, redacted),
    chargePlace: (charge) => redactPlaceName(shortPlace(charge.place), { category: charge.category, kind: 'charge' }, redacted),
    roadTrip: (name) => redactTripTitle(name, undefined, redacted),
  }), [redacted]);
  const [openDays, setOpenDays] = React.useState<Set<string>>(() => new Set(remembered ? listMemory.openDays : []));
  const [shown, setShown] = React.useState(() => (remembered ? listMemory.shownDays : DAYS_AT_A_TIME));
  const visible = searching ? groups : groups.slice(0, shown);
  const panelDay = wide ? visible.find((group) => openDays.has(group.day)) ?? visible[0] ?? null : null;

  const remember = (next: Set<string>) => {
    listMemory.openDays = new Set(next);
    setOpenDays(next);
  };
  const pick = (day: string) => {
    if (wide) { remember(new Set([day])); return; }
    const next = new Set(openDays);
    if (next.has(day)) next.delete(day); else next.add(day);
    remember(next);
  };
  const showMore = () => {
    listMemory.shownDays = shown + DAYS_AT_A_TIME;
    setShown(listMemory.shownDays);
  };
  const detail = (group: DayGroup) => (
    <DayDetail group={group} data={data} options={options} search={search} selected={selected} onSelect={onSelect} />
  );

  return (
    <div className="r-act-days">
      <div>
        <ul className="r-act-list r-act-daylist">
          {visible.map((group) => {
            // Search results open on phones, because the match can be any trip of the day.
            const open = wide ? group === panelDay : searching || openDays.has(group.day);
            return (
              <li key={group.day} data-activity-day={group.day}>
                <button type="button" className="r-act-dayrow" aria-expanded={wide ? undefined : open} aria-pressed={wide ? open : undefined}
                  onClick={() => pick(group.day)}>
                  <span className="r-act-main">
                    <span className="ttl">{daySentence(group.items, names)}</span>
                    <span className="meta">{[dayLabel(group.day, options.today), dayCounts(group.items)].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="r-act-dayval num">
                    {group.miles ? <b>{n1(group.miles)} mi</b> : null}
                    {group.kwh ? <span className="r-act-daykwh"><Zap aria-hidden="true" fill="currentColor" />{n0(group.kwh)} kWh</span> : null}
                  </span>
                  <ChevronDown className="r-act-daychev" aria-hidden="true" />
                  <DayRhythmBar day={group.day} items={group.items} />
                </button>
                {open && !wide ? <div className="r-act-dayopen">{detail(group)}</div> : null}
              </li>
            );
          })}
        </ul>
        {visible.length < groups.length ? (
          <button type="button" className="r-act-earlier" onClick={showMore}>Show earlier days</button>
        ) : null}
      </div>
      {panelDay ? (
        <section className="r-act-card r-act-daypanel" aria-label={dayLabel(panelDay.day, options.today)} data-activity-day-panel={panelDay.day}>
          <header>
            <p className="r-act-label">{dayLabel(panelDay.day, options.today)}</p>
            <h2>{daySentence(panelDay.items, names)}</h2>
          </header>
          {detail(panelDay)}
        </section>
      ) : null}
    </div>
  );
}

/** One day: the 24-hour strip and every trip, charge and parked period. */
function DayDetail({ group, data, options, search, selected, onSelect }: {
  group: DayGroup; data: ActivityData; options: FeedOptions; search: ActivitySearch; selected: ActivitySelection; onSelect: () => void;
}) {
  const efficiency = useEfficiencyUnit();
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set(listMemory.expandedIds));
  const chargeRoadTripMap = React.useMemo(() => {
    const map = new Map<string, ActivityRoadTrip>();
    for (const rt of data.roadTrips ?? []) {
      for (const charge of rt.charges) map.set(charge.id, rt);
    }
    return map;
  }, [data.roadTrips]);
  const toggleExpanded = (id: string) => {
    if (listMemory.expandedIds.has(id)) listMemory.expandedIds.delete(id);
    else listMemory.expandedIds.add(id);
    setExpandedIds(new Set(listMemory.expandedIds));
  };
  return (
    <>
      {options.filter === 'all' && !options.place ? (
        <DayRhythmStrip day={group.day} items={group.items} selected={selected} search={search} onSelect={onSelect} />
      ) : null}
      {group.items.map((item) => (
        <ActivityListItem
          key={`${item.kind}-${item.id}`}
          efficiency={efficiency}
          item={item}
          index={0}
          animate={false}
          search={search}
          selected={selected}
          expanded={item.kind === 'road_trip' ? expandedIds.has(item.id) : false}
          onToggleExpand={toggleExpanded}
          chargeRoadTrip={item.kind === 'charge' && options.filter === 'charges' ? chargeRoadTripMap.get(item.id) ?? null : null}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

function dayLabel(day: string, today: string) {
  if (day === today) return 'Today';
  if (day === shiftDay(today, -1)) return 'Yesterday';
  return formatAppDate(new Date(`${day}T12:00:00Z`), { weekday: 'short', month: 'short', day: 'numeric', year: undefined });
}
