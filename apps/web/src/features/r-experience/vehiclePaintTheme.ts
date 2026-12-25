import React from 'react';
import { useDocumentTheme } from '@panda/ui/hooks';

export type R2PaintKey =
  | 'catalina'
  | 'esker'
  | 'halfmoon'
  | 'glacier'
  | 'midnight'
  | 'forest'
  | 'borealis'
  | 'launch';

export interface R2PaintDefinition {
  key: R2PaintKey;
  name: string;
  swatch: string;
  carFilter: string;
  dark: readonly [string, string, string];
  light: readonly [string, string, string];
  safariBarDark: string;
  safariBarLight: string;
}

/** Official Rivian R2 exterior paint palette (8 finishes). */
export const OFFICIAL_R2_PAINTS: readonly R2PaintDefinition[] = [
  {
    key: 'catalina',
    name: 'Catalina Cove',
    swatch: 'linear-gradient(135deg,#3d818e,#1c424b)',
    carFilter: 'none',
    dark: ['rgba(46,132,144,0.56)', 'rgba(24,72,86,0.36)', 'rgba(12,28,36,0.22)'],
    light: ['rgba(62,150,164,0.30)', 'rgba(120,182,192,0.20)', 'rgba(208,224,232,0.14)'],
    safariBarDark: '#16353d',
    safariBarLight: '#dcebef',
  },
  {
    key: 'esker',
    name: 'Esker Silver',
    swatch: 'linear-gradient(135deg,#d4dbe2,#858f99)',
    carFilter: 'saturate(0.08) brightness(1.30) contrast(0.96)',
    dark: ['rgba(164,178,194,0.36)', 'rgba(84,94,106,0.22)', 'rgba(30,36,42,0.14)'],
    light: ['rgba(154,168,184,0.26)', 'rgba(196,204,214,0.18)', 'rgba(226,232,238,0.12)'],
    safariBarDark: '#2a3037',
    safariBarLight: '#e9edf2',
  },
  {
    key: 'halfmoon',
    name: 'Half Moon Grey',
    swatch: 'linear-gradient(135deg,#8a929b,#434950)',
    carFilter: 'saturate(0.14) brightness(0.96)',
    dark: ['rgba(108,118,130,0.40)', 'rgba(54,60,68,0.24)', 'rgba(24,28,32,0.14)'],
    light: ['rgba(118,128,140,0.24)', 'rgba(174,182,192,0.16)', 'rgba(220,225,232,0.12)'],
    safariBarDark: '#23272c',
    safariBarLight: '#e5e8ec',
  },
  {
    key: 'glacier',
    name: 'Glacier White',
    swatch: 'linear-gradient(135deg,#f3f6f8,#b4bcc4)',
    carFilter: 'saturate(0.05) brightness(1.52) contrast(0.92)',
    dark: ['rgba(186,204,220,0.32)', 'rgba(92,108,124,0.20)', 'rgba(32,38,46,0.12)'],
    light: ['rgba(168,186,202,0.24)', 'rgba(206,216,226,0.16)', 'rgba(232,238,244,0.12)'],
    safariBarDark: '#2c333b',
    safariBarLight: '#ecf0f4',
  },
  {
    key: 'midnight',
    name: 'Midnight',
    swatch: 'linear-gradient(135deg,#3b414a,#111418)',
    carFilter: 'saturate(0.12) brightness(0.56) contrast(1.18)',
    dark: ['rgba(74,84,98,0.36)', 'rgba(34,40,48,0.24)', 'rgba(14,17,22,0.16)'],
    light: ['rgba(88,98,112,0.22)', 'rgba(154,164,176,0.16)', 'rgba(212,218,226,0.12)'],
    safariBarDark: '#171b21',
    safariBarLight: '#e2e5ea',
  },
  {
    key: 'forest',
    name: 'Forest Green',
    swatch: 'linear-gradient(135deg,#41735a,#1b3528)',
    carFilter: 'hue-rotate(-32deg) saturate(0.95)',
    dark: ['rgba(52,118,86,0.52)', 'rgba(24,62,44,0.32)', 'rgba(12,28,20,0.18)'],
    light: ['rgba(64,132,96,0.28)', 'rgba(124,178,148,0.18)', 'rgba(206,226,214,0.14)'],
    safariBarDark: '#163325',
    safariBarLight: '#dcebe2',
  },
  {
    key: 'borealis',
    name: 'Borealis',
    swatch: 'linear-gradient(135deg,#7e5ca3,#35224a)',
    carFilter: 'hue-rotate(84deg) saturate(1.18) brightness(0.94)',
    dark: ['rgba(116,78,158,0.52)', 'rgba(58,36,86,0.32)', 'rgba(24,16,38,0.18)'],
    light: ['rgba(126,88,170,0.28)', 'rgba(176,146,208,0.18)', 'rgba(226,214,240,0.14)'],
    safariBarDark: '#2c1e3f',
    safariBarLight: '#e9e1f2',
  },
  {
    key: 'launch',
    name: 'Launch Green',
    swatch: 'linear-gradient(135deg,#8d9e80,#4a5642)',
    carFilter: 'hue-rotate(-68deg) saturate(0.68) brightness(1.06)',
    dark: ['rgba(118,140,104,0.48)', 'rgba(60,74,52,0.30)', 'rgba(24,32,20,0.18)'],
    light: ['rgba(124,148,110,0.28)', 'rgba(176,194,164,0.18)', 'rgba(224,234,216,0.14)'],
    safariBarDark: '#2a3324',
    safariBarLight: '#e7eee2',
  },
] as const;

const PAINT_BY_KEY = new Map<R2PaintKey, R2PaintDefinition>(
  OFFICIAL_R2_PAINTS.map((item) => [item.key, item]),
);

const STORAGE_KEY = 'r.vehiclePaintTheme.v1';
const CHANGE_EVENT = 'r:vehicle-paint-theme-change';
let lastDetectedPaintKey: R2PaintKey = 'catalina';

export interface StoredPaintTheme {
  matchPaint: boolean;
  overrideKey: R2PaintKey | null;
}

const DEFAULT_PREF: StoredPaintTheme = {
  matchPaint: true,
  overrideKey: null,
};

export function matchVehiclePaintKey(colorName: string | null | undefined): R2PaintKey {
  const normalized = (colorName ?? '').trim().toLowerCase();
  if (!normalized) return 'catalina';
  if (normalized.includes('catalina')) return 'catalina';
  if (normalized.includes('esker') || normalized.includes('silver')) return 'esker';
  if (normalized.includes('half moon') || normalized.includes('grey') || normalized.includes('gray')) return 'halfmoon';
  if (normalized.includes('glacier') || normalized.includes('white')) return 'glacier';
  if (normalized.includes('midnight') || normalized.includes('black')) return 'midnight';
  if (normalized.includes('launch')) return 'launch';
  if (normalized.includes('forest') || normalized.includes('green')) return 'forest';
  if (normalized.includes('borealis') || normalized.includes('purple')) return 'borealis';
  return 'catalina';
}

export function getPaintDefinition(key: R2PaintKey): R2PaintDefinition {
  return PAINT_BY_KEY.get(key) ?? OFFICIAL_R2_PAINTS[0]!;
}

export function readStoredPaintTheme(): StoredPaintTheme {
  if (typeof window === 'undefined') return DEFAULT_PREF;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREF;
    const parsed = JSON.parse(raw) as Partial<StoredPaintTheme>;
    const overrideKey = parsed.overrideKey && PAINT_BY_KEY.has(parsed.overrideKey as R2PaintKey)
      ? parsed.overrideKey as R2PaintKey
      : null;
    return {
      matchPaint: parsed.matchPaint !== false,
      overrideKey,
    };
  } catch {
    return DEFAULT_PREF;
  }
}

export function writeStoredPaintTheme(next: StoredPaintTheme) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

export function applyPaintCssVars(paintKey: R2PaintKey, matchPaint: boolean, isDark: boolean) {
  if (typeof document === 'undefined') return;
  const activePaint = getPaintDefinition(paintKey);
  const glowPaint = matchPaint ? activePaint : getPaintDefinition('halfmoon');
  const stops = isDark ? glowPaint.dark : glowPaint.light;
  const root = document.documentElement;
  root.dataset.rPaint = activePaint.key;
  root.style.setProperty('--r-glow-a', stops[0]);
  root.style.setProperty('--r-glow-b', stops[1]);
  root.style.setProperty('--r-glow-c', stops[2]);
  root.style.setProperty('--r-paint-swatch', activePaint.swatch);
  root.style.setProperty('--r-car-filter', activePaint.carFilter);

  // Sync Safari browser top bar tint when not in iOS Home Screen standalone mode.
  // In standalone mode, keeping <meta name="theme-color"> absent lets
  // apple-mobile-web-app-status-bar-style="black-translucent" render the live
  // radial gradient + R2 car seamlessly behind the iOS clock & battery.
  const isStandalone = typeof window !== 'undefined' && (
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
    || Boolean((window.navigator as { standalone?: boolean }).standalone)
  );
  const existingMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-r-paint-bar]');
  if (isStandalone) {
    existingMeta?.remove();
  } else {
    const barColor = isDark ? glowPaint.safariBarDark : glowPaint.safariBarLight;
    const meta = existingMeta ?? (() => {
      const el = document.createElement('meta');
      el.name = 'theme-color';
      el.dataset.rPaintBar = 'true';
      document.head.appendChild(el);
      return el;
    })();
    meta.content = barColor;
  }
}

export function useVehiclePaintTheme(vehicleColor?: string | null) {
  const isDark = useDocumentTheme();
  const [pref, setPref] = React.useState<StoredPaintTheme>(() => readStoredPaintTheme());
  const [detectedKey, setDetectedKey] = React.useState<R2PaintKey>(() => {
    if (vehicleColor?.trim()) {
      lastDetectedPaintKey = matchVehiclePaintKey(vehicleColor);
    }
    return lastDetectedPaintKey;
  });

  React.useEffect(() => {
    if (!vehicleColor?.trim()) return;
    const nextDetected = matchVehiclePaintKey(vehicleColor);
    if (nextDetected !== lastDetectedPaintKey) {
      lastDetectedPaintKey = nextDetected;
      setDetectedKey(nextDetected);
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    } else {
      setDetectedKey(nextDetected);
    }
  }, [vehicleColor]);

  const activeKey = pref.overrideKey ?? detectedKey;

  React.useEffect(() => {
    const sync = () => {
      setPref(readStoredPaintTheme());
      setDetectedKey(lastDetectedPaintKey);
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  React.useEffect(() => {
    applyPaintCssVars(activeKey, pref.matchPaint, isDark);
  }, [activeKey, pref.matchPaint, isDark]);

  const setMatchPaint = React.useCallback((matchPaint: boolean) => {
    const next = { ...readStoredPaintTheme(), matchPaint };
    setPref(next);
    writeStoredPaintTheme(next);
  }, []);

  const setPaintKey = React.useCallback((key: R2PaintKey | null) => {
    const next = { ...readStoredPaintTheme(), matchPaint: true, overrideKey: key };
    setPref(next);
    writeStoredPaintTheme(next);
  }, []);

  return {
    activeKey,
    detectedKey,
    activePaint: getPaintDefinition(activeKey),
    matchPaint: pref.matchPaint,
    overrideKey: pref.overrideKey,
    setMatchPaint,
    setPaintKey,
  };
}
