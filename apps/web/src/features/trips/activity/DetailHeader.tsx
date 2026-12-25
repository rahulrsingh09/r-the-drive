import { ChevronDown, ChevronLeft, ChevronUp, Eye, EyeOff } from 'lucide-react';
import { redactTripTitle, togglePrivacyMode, usePrivacyMode } from '../../privacy/privacyMode';
import type { ActivityEvent, ActivityRoadTrip } from './activityModel';
import { ActivityItemLink, type ActivitySearch } from './activitySearch';

export interface DetailPosition {
  index: number;
  total: number;
  newer: ActivityEvent | null;
  older: ActivityEvent | null;
}

/** Detail header: back, optional parent Road Trip shortcut, "Trip · N of M", and newer/older buttons. */
export function DetailHeader({ kind, position, search, parentRoadTrip = null, onBack }: {
  kind: 'trip' | 'charge' | 'road_trip';
  position: DetailPosition | null;
  search: ActivitySearch;
  parentRoadTrip?: ActivityRoadTrip | null;
  onBack: () => void;
}) {
  const redacted = usePrivacyMode();
  const label = kind === 'road_trip' ? 'Road trip' : kind === 'trip' ? 'Trip' : 'Charge';
  const nav = (item: ActivityEvent | null, navLabel: string, Icon: typeof ChevronUp) => (item ? (
    <ActivityItemLink item={item} search={search} className="r-act-iconbtn" aria-label={navLabel} data-detail-nav={navLabel.toLowerCase()}>
      <Icon aria-hidden="true" />
    </ActivityItemLink>
  ) : (
    <span className="r-act-iconbtn off" aria-hidden="true"><Icon /></span>
  ));
  return (
    <div className="r-act-dhead-wrap">
      <div className="r-act-dhead">
        <div className="r-act-dhead-pill">
          <button type="button" className="r-act-back-btn" aria-label="Back to activity" onClick={onBack}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <h2 className="r-act-dhead-t" data-detail-position>
            {label}
            {position ? <span className="muted"> · {position.index + 1} of {position.total}</span> : null}
          </h2>
        </div>
        <div className="r-act-dnav">
          <button
            type="button"
            className="r-act-iconbtn"
            aria-pressed={redacted}
            data-privacy-toggle=""
            aria-label={redacted ? 'Disable privacy redact mode' : 'Enable privacy redact mode'}
            title={redacted ? 'Global privacy mode on — click to show full locations' : 'Redact all trips and maps for screenshots'}
            onClick={() => togglePrivacyMode()}
          >
            {redacted ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </button>
          {nav(position?.newer ?? null, 'Newer', ChevronUp)}
          {nav(position?.older ?? null, 'Older', ChevronDown)}
        </div>
      </div>
      {parentRoadTrip ? (
        <div className="r-act-rt-backbar">
          <ActivityItemLink item={parentRoadTrip} search={search} className="r-act-rt-backpill" data-road-trip-back>
            <ChevronLeft aria-hidden="true" />
            <span className="r-act-rt-backtitle">Back to {redactTripTitle(parentRoadTrip.name, undefined, redacted)}</span>
            <span className="muted num">{parentRoadTrip.trips.length} drives · {parentRoadTrip.charges.length} charges</span>
          </ActivityItemLink>
        </div>
      ) : null}
    </div>
  );
}
