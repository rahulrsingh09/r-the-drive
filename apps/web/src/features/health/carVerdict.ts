import type { TireHistoryResponse, VehicleHealth, VehicleStatus } from '@panda/types';
import { closures, vehicleHealthRows, type TireReading } from './carModel';

/** The one answer for the whole car. Car opens with it, and Now repeats it in one line. */
export interface CarVerdict {
  /** 'none' means that the car sent nothing to judge, so R does not say that all is good. */
  state: 'ok' | 'warn' | 'none';
  title: string;
  detail: string;
}

const POSITIONS = ['fl', 'fr', 'rl', 'rr'] as const;

/** What to do about a warning in the vehicle health list. */
const HEALTH_WARNING: Record<string, [title: string, detail: string]> = {
  thermal: ['Battery temperature event', 'Check the car screen for a message from Rivian.'],
  'twelve-volt': ['12 V battery needs a look', 'Check the car screen, or ask Rivian service.'],
  'brake-fluid': ['Brake fluid is low', 'Have it checked before a long drive.'],
  'washer-fluid': ['Washer fluid is low', 'Top it up when you can.'],
  alarm: ['The alarm is on', 'Check the car or its cameras.'],
};

/** Rows that say something about the car but ask nothing of the driver. */
const QUIET_ROWS = new Set(['tires', 'derate', 'service-mode', 'software']);

function closureWarning(label: string, value: string): Pick<CarVerdict, 'title' | 'detail'> {
  if (label === 'Doors' && value === 'Unlocked') return { title: 'The doors are unlocked', detail: 'Lock the car when you leave it.' };
  return {
    title: label === 'Doors' ? 'A door is open' : label === 'Windows' ? 'A window is open' : `The ${label.toLowerCase()} is open`,
    detail: 'Close it before you leave the car.',
  };
}

export function carVerdict({ status, health, tires, tireHistory, targetPsi, locked, feedIssue }: {
  status: VehicleStatus | null | undefined;
  health: VehicleHealth | null | undefined;
  tires: readonly TireReading[];
  tireHistory: TireHistoryResponse | null | undefined;
  targetPsi: number;
  locked: boolean | null;
  feedIssue?: { title: string; key: string } | null | undefined;
}): CarVerdict {
  if (feedIssue) {
    return feedIssue.key.startsWith('needs_reauth')
      ? { state: 'warn', title: 'Rivian needs a new sign-in', detail: 'Reconnect it in Settings to get new readings.' }
      : { state: 'warn', title: 'No new data from the car', detail: 'R keeps trying. These are the last readings.' };
  }

  const summary = tireHistory?.summary;
  const uniformColdDrop = summary?.uniform_cold_drop ?? false;
  const leaking = tires.find(tire => summary?.[tire.position]?.slow_leak);
  if (leaking) {
    const delta = summary?.[leaking.position]?.delta_psi;
    return {
      state: 'warn',
      title: `${leaking.label} tire is losing air`,
      detail: `${delta != null ? `Down ${Math.abs(delta).toFixed(1)} psi in ${tireHistory?.days ?? 14} days. ` : ''}Check it for a leak.`,
    };
  }
  const low = tires.filter(tire => tire.tone === 'warning' || tire.tone === 'danger');
  if (low.length > 0) {
    const title = low.length === 1 ? `${low[0]!.label} tire is low` : low.length === 4 ? 'All four tires are low' : `${low.length} tires are low`;
    return { state: 'warn', title, detail: `${uniformColdDrop ? 'Cold weather did this. ' : ''}Add air to ${targetPsi} psi.` };
  }

  const doors = closures(status, health, locked);
  const open = doors.find(item => item.state === 'warn');
  if (open) return { state: 'warn', ...closureWarning(open.label, open.value) };

  const rows = vehicleHealthRows(status, health, [...tires]);
  const warning = rows.find(row => row.state === 'warn' && !QUIET_ROWS.has(row.key));
  if (warning) {
    const [title, detail] = HEALTH_WARNING[warning.key] ?? [`${warning.label}: ${warning.value}`, 'Check the car screen.'];
    return { state: 'warn', title, detail };
  }

  if (![...doors, ...rows].some(item => item.state === 'ok')) {
    return { state: 'none', title: 'No readings yet', detail: 'The car has not reported its tires, doors or systems.' };
  }
  if (uniformColdDrop) {
    const deltas = POSITIONS.map(pos => summary?.[pos]?.delta_psi).filter((d): d is number => d != null && Number.isFinite(d));
    const average = deltas.length ? Math.abs(deltas.reduce((sum, value) => sum + value, 0) / deltas.length) : null;
    return { state: 'ok', title: 'All good', detail: `Cold weather took ${average != null ? `${average.toFixed(1)} psi` : 'some air'} from all four tires. That is normal.` };
  }
  return { state: 'ok', title: 'All good', detail: 'Everything the car reports looks fine.' };
}
