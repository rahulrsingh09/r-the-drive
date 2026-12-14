import React from 'react';
import { Search, X } from 'lucide-react';
import { CATEGORY_LABEL, chargeTitle, tripTitle, type ActivityItem } from './activityModel';

export function matchesActivityQuery(item: ActivityItem, rawQuery: string): boolean {
  const q = rawQuery.trim().toLocaleLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((token) => matchesSingleToken(item, token));
}

function matchesSingleToken(item: ActivityItem, token: string): boolean {
  if (token === 'unpriced' || token === 'nocost') {
    if (item.kind === 'charge') return item.cost == null;
    if (item.kind === 'road_trip') return item.unpricedCount > 0;
    return false;
  }
  if (item.kind === 'trip') {
    const title = tripTitle(item);
    const haystack = [
      title,
      item.from.name,
      item.to.name,
      item.trip.start_place,
      item.trip.end_place,
      ...(item.trip.tags ?? []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return haystack.includes(token);
  }
  if (item.kind === 'charge') {
    const title = chargeTitle(item);
    const haystack = [
      title,
      item.place,
      CATEGORY_LABEL[item.category],
      item.dc ? 'dc fast dcfc' : 'ac',
      item.session.network_vendor,
      item.session.rivian_city,
      item.cost == null ? 'unpriced not set' : item.cost === 0 ? 'free' : '',
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return haystack.includes(token);
  }
  if (item.kind === 'road_trip') {
    const childPlaces = [
      ...item.trips.map((t) => tripTitle(t)),
      ...item.charges.map((c) => chargeTitle(c)),
    ];
    const haystack = [item.name, item.defaultName, 'road trip', ...childPlaces]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return haystack.includes(token);
  }
  if (item.kind === 'parked') return 'parked'.includes(token);
  return 'gap odometer'.includes(token);
}

export function ActivitySearchBar({
  query,
  onChange,
}: {
  query: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const expand = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) setTimeout(() => inputRef.current?.focus(), 0);
      else onChange('');
      return next;
    });
  };

  if (!open && !query) {
    return (
      <div className="r-act-search-row">
        <button
          type="button"
          className="r-act-search-btn"
          aria-expanded={false}
          aria-label="Search activity"
          onClick={expand}
        >
          <Search aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="r-act-search-row">
      <button
        type="button"
        className="r-act-search-btn"
        aria-expanded={true}
        aria-label="Hide activity search"
        onClick={expand}
      >
        <Search aria-hidden="true" />
      </button>
      <div className="r-act-search-box">
        <input
          ref={inputRef}
          type="search"
          aria-label="Search activity"
          placeholder="Search places, DC, unpriced…"
          value={query}
          onChange={(event) => onChange(event.target.value)}
        />
        {query ? (
          <button
            type="button"
            className="r-act-search-clear"
            aria-label="Clear search"
            onClick={() => { onChange(''); inputRef.current?.focus(); }}
          >
            <X aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
