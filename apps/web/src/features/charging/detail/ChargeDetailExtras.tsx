import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useUpdateChargeSession } from '@panda/hooks';
import { Button } from '@panda/ui/primitives';
import { n1, usd, type ActivityCharge } from '../../trips/activity/activityModel';

export interface ChargeEnergySplitData {
  totalKwh: number;
  storedKwh: number;
  overheadKwh: number;
  storedPct: number;
  overheadPct: number;
}

/**
 * Guarded plug-to-battery energy split from Parallax telemetry.
 * Suppresses legacy schema v1 pack-capacity values (~90 kWh) whenever pack > total.
 */
export function computeChargeEnergySplit(charge: Pick<ActivityCharge, 'kwh' | 'session'>): ChargeEnergySplitData | null {
  const pack = charge.session.parallax_pack_energy_kwh;
  const rawTotal = charge.session.parallax_total_charged_kwh ?? charge.kwh;
  if (
    pack == null
    || rawTotal == null
    || !Number.isFinite(pack)
    || !Number.isFinite(rawTotal)
    || pack <= 0
    || rawTotal <= 0
    || pack > rawTotal
  ) {
    return null;
  }
  const storedPct = Math.max(1, Math.min(100, Math.round((pack / rawTotal) * 100)));
  const overheadPct = Math.max(0, 100 - storedPct);
  const overheadKwh = Math.max(0, rawTotal - pack);
  return { totalKwh: rawTotal, storedKwh: pack, overheadKwh, storedPct, overheadPct };
}

export function ChargeEnergySplit({ charge }: { charge: ActivityCharge }) {
  const split = computeChargeEnergySplit(charge);
  const [expanded, setExpanded] = React.useState(false);
  if (!split) return null;

  return (
    <section className="r-act-energy-split" aria-label="Plug to battery breakdown">
      <div className="r-act-split-head">
        <span>Plug → Battery</span>
        <button
          type="button"
          className="r-act-split-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{split.storedPct}% into battery · {split.overheadPct}% warming &amp; overhead</span>
          <ChevronDown aria-hidden="true" data-open={expanded || undefined} />
        </button>
      </div>
      <div
        className="r-act-split-bar"
        role="img"
        aria-label={`${split.storedPct}% stored in battery, ${split.overheadPct}% warming and overhead`}
      >
        <div className="r-act-split-stored" style={{ width: `${split.storedPct}%` }} />
        {split.overheadPct > 0 ? <div className="r-act-split-overhead" style={{ width: `${split.overheadPct}%` }} /> : null}
      </div>
      {expanded ? (
        <dl className="r-act-split-rows">
          <div><dt>Delivered from plug</dt><dd className="num">{n1(split.totalKwh)} kWh</dd></div>
          <div><dt>Stored in battery</dt><dd className="num">{n1(split.storedKwh)} kWh</dd></div>
          <div><dt>Warming &amp; overhead</dt><dd className="num">{n1(split.overheadKwh)} kWh</dd></div>
        </dl>
      ) : null}
    </section>
  );
}

export function stationRatePresets(charge: ActivityCharge, charges: readonly ActivityCharge[]): number[] {
  const samePlace = charges
    .filter((item) => item.id !== charge.id && item.place === charge.place && item.kwh > 0.5 && item.cost != null && item.cost > 0)
    .map((item) => Number((item.cost! / item.kwh).toFixed(2)))
    .filter((rate) => rate > 0.02 && rate < 3);
  const unique = Array.from(new Set(samePlace));
  if (unique.length > 0) return unique.slice(0, 3);
  return charge.dc ? [0.36, 0.48, 0.56] : [0.15, 0.20];
}

export function ChargeCostSheet({
  charge,
  charges,
  vehicleId,
  onClose,
}: {
  charge: ActivityCharge;
  charges: readonly ActivityCharge[];
  vehicleId: string;
  onClose: () => void;
}) {
  const update = useUpdateChargeSession(vehicleId);
  const presets = React.useMemo(() => stationRatePresets(charge, charges), [charge, charges]);
  const [totalInput, setTotalInput] = React.useState(charge.cost != null && charge.cost > 0 ? charge.cost.toFixed(2) : '');
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const parsedTotal = Number(totalInput.replace(/[$,\s]/g, ''));
  const validTotal = totalInput.trim().length > 0 && Number.isFinite(parsedTotal) && parsedTotal >= 0 && parsedTotal <= 100_000;
  const impliedRate = validTotal && charge.kwh > 0 ? parsedTotal / charge.kwh : null;

  const saveTotal = (amount: number) => {
    setError(null);
    update.mutate(
      { sessionId: charge.id, cost_mode: 'manual', cost_usd: Number(amount.toFixed(2)) },
      {
        onSuccess: onClose,
        onError: () => setError('Could not save cost. Try again.'),
      },
    );
  };

  const markFree = () => {
    setError(null);
    update.mutate(
      { sessionId: charge.id, cost_mode: 'free' },
      {
        onSuccess: onClose,
        onError: () => setError('Could not update cost. Try again.'),
      },
    );
  };

  return createPortal(
    <div
      className="r-ios-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Set charge cost"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="r-ios-sheet">
        <div className="r-ios-sheet-grab" aria-hidden="true" />
        <div className="r-ios-sheet-head">
          <div>
            <h3>Set charge cost</h3>
            <p className="muted num">+{n1(charge.kwh)} kWh · {charge.place}</p>
          </div>
          <button type="button" className="r-ios-sheet-close" onClick={onClose} aria-label="Close">
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="r-ios-sheet-chips" role="group" aria-label="Quick rate presets">
          {presets.map((rate) => {
            const est = charge.kwh * rate;
            return (
              <button
                key={rate}
                type="button"
                className="r-ios-chip"
                disabled={update.isPending}
                onClick={() => {
                  if (charge.kwh > 0) saveTotal(est);
                }}
              >
                <strong>${rate.toFixed(2)}/kWh</strong>
                {charge.kwh > 0 ? <small className="num">{usd(est)}</small> : null}
              </button>
            );
          })}
          <button
            type="button"
            className="r-ios-chip"
            disabled={update.isPending}
            onClick={markFree}
          >
            <strong>Free</strong>
            <small>$0.00</small>
          </button>
        </div>

        <form
          className="r-ios-sheet-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!validTotal) {
              setError('Enter the total amount you paid.');
              return;
            }
            saveTotal(parsedTotal);
          }}
          noValidate
        >
          <label className="sr-only" htmlFor="r-cost-sheet-input">Total paid ($)</label>
          <input
            ref={inputRef}
            id="r-cost-sheet-input"
            inputMode="decimal"
            autoComplete="off"
            placeholder="$ total, e.g. 24.50"
            value={totalInput}
            onChange={(event) => { setTotalInput(event.target.value); setError(null); }}
          />
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </form>
        {error ? <p className="r-act-note r-act-error" role="alert">{error}</p>
          : impliedRate != null ? <p className="r-act-note num">About ${impliedRate.toFixed(3)}/kWh</p> : null}
      </div>
    </div>,
    document.body,
  );
}

export function CostTrigger({
  cost,
  editable,
  onOpen,
}: {
  cost: number | null;
  editable: boolean;
  onOpen: () => void;
}) {
  const text = cost == null ? <span className="r-act-pill">Not set</span> : cost === 0 ? 'Free' : usd(cost);
  if (!editable) {
    return <p className="v num" data-charge-cost>{text}</p>;
  }
  return (
    <button
      type="button"
      className="v num r-act-cost-trigger"
      data-charge-cost
      onClick={onOpen}
    >
      {text}
      <ChevronRight className="r-act-cost-chevron" aria-hidden="true" />
    </button>
  );
}
