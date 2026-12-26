import React from 'react';
import { useMe } from '@panda/hooks';
import { RAppLayout, RPageHeader } from '../r-experience/RAppLayout';
import { RFold } from '../r-experience/RFold';
import { RAppearanceCard } from './RAppearanceCard';
import { RAccountCard } from './RAccountCard';
import { RSignInCard } from './RSignInCard';
import { RRivianCard } from './RRivianCard';
import { RExternalCard } from './RExternalCard';
import { RRatesCard } from './RRatesCard';
import { RBackupsCard } from './RBackupsCard';
import { RApiAccessCard } from './RApiAccessCard';
import '../r-experience/r-settings.css';

/** Settings sections: a short list, and each row opens its card. Old `?section=` values open the section that replaced them. */
export const R_SETTINGS_SECTIONS = ['appearance', 'account', 'sign-in', 'rivian', 'maps', 'rates', 'api', 'backups'] as const;
export type RSettingsSection = typeof R_SETTINGS_SECTIONS[number];

const SECTIONS: Array<{ key: RSettingsSection; title: string; sub: string; card: React.ComponentType }> = [
  { key: 'appearance', title: 'Appearance', sub: 'Light or dark, and the car color', card: RAppearanceCard },
  { key: 'rivian', title: 'Rivian account', sub: 'Connection and charging history', card: RRivianCard },
  { key: 'rates', title: 'Charging rates', sub: 'What a charge costs at home and at work', card: RRatesCard },
  { key: 'account', title: 'Account', sub: 'Password and sign out', card: RAccountCard },
  { key: 'sign-in', title: 'Sign-in methods', sub: 'Password or single sign-on', card: RSignInCard },
  { key: 'maps', title: 'Maps & connected services', sub: 'Map background and address lookup', card: RExternalCard },
  { key: 'api', title: 'API access', sub: 'Read-only keys for integrations', card: RApiAccessCard },
  { key: 'backups', title: 'Backups', sub: 'Copies of your data', card: RBackupsCard },
];

const LEGACY_SECTIONS: Record<string, RSettingsSection> = {
  account: 'account',
  authentication: 'sign-in',
  vehicles: 'rivian',
  charging: 'rates',
  places: 'rates',
  backup: 'backups',
};

export function rSettingsSection(value: string | undefined): RSettingsSection | undefined {
  if (!value) return undefined;
  return (R_SETTINGS_SECTIONS as readonly string[]).includes(value) ? value as RSettingsSection : LEGACY_SECTIONS[value];
}

export function SettingsContent({ initialSection, oidcFeedback, oidcFeedbackKind }: {
  initialSection?: RSettingsSection | undefined;
  oidcFeedback?: string;
  oidcFeedbackKind?: 'success' | 'error';
} = {}) {
  React.useEffect(() => {
    if (!initialSection) return;
    const target = document.getElementById(initialSection);
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
  }, [initialSection]);
  const role = useMe().data?.role;
  // Only an admin can see backups; the card shows nothing to others.
  const sections = SECTIONS.filter(({ key }) => key !== 'backups' || role === 'admin' || role === 'super_user');
  return (
    <RAppLayout activeKey="settings">
      <RPageHeader title="Settings" sub="Account, sign-in and rates" />
      {oidcFeedback && (
        <p className={`r-banner ${oidcFeedbackKind === 'error' ? 'r-banner-error' : 'r-banner-offline'}`} role={oidcFeedbackKind === 'error' ? 'alert' : 'status'}>
          <span>{oidcFeedback}</span>
        </p>
      )}
      <div className="r-set-grid">
        {sections.map(({ key, title, sub, card: SectionCard }) => (
          <RFold key={key} title={title} sub={sub} defaultOpen={key === initialSection}><SectionCard /></RFold>
        ))}
      </div>
    </RAppLayout>
  );
}
