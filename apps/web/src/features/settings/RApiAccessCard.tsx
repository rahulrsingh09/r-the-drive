import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, queryKeys, useResolvedVehicleSelection } from '@panda/hooks';
import type { ApiKeyRecord } from '@panda/types';
import { rWhen } from '../r-experience/RAppLayout';

/** Keys that still authenticate: not revoked, not expired, and on the supported read level. */
export function rActiveApiKeys(keys: ApiKeyRecord[] | undefined, vehicleId: string | null, now = Date.now()): ApiKeyRecord[] {
  return (keys ?? []).filter(key => !key.revoked_at
    && (!vehicleId || key.vehicle_id === vehicleId)
    && (!key.expires_at || new Date(key.expires_at).getTime() > now)
    && key.access_level === 'read');
}

/** One line under a key: when it was made, last used and when it expires. */
export function rApiKeyLine(key: ApiKeyRecord, now = Date.now()): string {
  const parts = [`Created ${rWhen(key.created_at, now) ?? 'recently'}`];
  parts.push(key.last_used_at ? `last used ${rWhen(key.last_used_at, now)}` : 'not used yet');
  parts.push(key.expires_at ? `expires ${rWhen(key.expires_at, now)}` : 'no expiry');
  return parts.join(' · ');
}

/**
 * Read-only integration keys for the selected vehicle. A new key's secret is held only in this
 * component's state until Done is pressed; it is never logged, cached or written anywhere else.
 */
export function RApiAccessCard() {
  const queryClient = useQueryClient();
  const { effectiveVehicleId } = useResolvedVehicleSelection();
  const vehicleId = effectiveVehicleId ?? null;
  const keys = useQuery({ queryKey: queryKeys.apiKeys.all, queryFn: () => api.listApiKeys(), retry: false });
  const [name, setName] = React.useState('Claude');
  const [secret, setSecret] = React.useState<{ key: string; name: string } | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [confirming, setConfirming] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<{ text: string; error: boolean } | null>(null);

  const create = useMutation({
    mutationFn: (keyName: string) => api.createApiKey({ vehicle_id: vehicleId as string, name: keyName }),
    onSuccess: (result) => {
      setSecret({ key: result.key, name: result.record.name });
      setCopied(false);
      setMessage(null);
      create.reset();
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
    },
    onError: () => setMessage({ text: 'The key was not created. Only a vehicle owner or manager can create one.', error: true }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeApiKey(id),
    onSuccess: () => {
      setConfirming(null);
      setMessage({ text: 'Key revoked. Anything using it stops working now.', error: false });
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
    },
    onError: () => setMessage({ text: 'The key was not revoked. Try again.', error: true }),
  });

  const trimmed = name.trim();
  const active = rActiveApiKeys(keys.data, vehicleId);

  async function copy() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.key);
      setCopied(true);
    } catch {
      setCopied(false);
      setMessage({ text: 'Copy did not work here. Select the key and copy it.', error: true });
    }
  }

  return (
    <section id="api" className="r-card r-pad r-rise" style={{ '--i': 5 } as React.CSSProperties} aria-labelledby="settings-api-title">
      <div className="r-ctitle"><h2 id="settings-api-title">API access</h2><span className="r-muted">read-only keys</span></div>
      <p className="r-note">A key lets an integration read this car&apos;s data. It can&apos;t change anything or send commands. Keys expire after 90 days.</p>

      {secret ? (
        <div className="r-setform" role="group" aria-label="New key">
          <label>
            <span>Your new key for {secret.name}. Copy it now: it won&apos;t be shown again.</span>
            <input readOnly value={secret.key} autoComplete="off" spellCheck={false} aria-label="New read key"
              onFocus={event => event.currentTarget.select()} />
          </label>
          <button type="button" className="r-btn" onClick={() => { void copy(); }}>{copied ? 'Copied' : 'Copy key'}</button>
          <button type="button" className="r-tablelink" onClick={() => { setSecret(null); setCopied(false); }}>Done</button>
        </div>
      ) : (
        <form className="r-setform" noValidate onSubmit={(event) => {
          event.preventDefault();
          setMessage(null);
          if (!trimmed || !vehicleId) return;
          create.mutate(trimmed);
        }}>
          <label>
            <span>Key name</span>
            <input name="api-key-name" value={name} maxLength={80} autoComplete="off" onChange={event => setName(event.target.value)} />
          </label>
          <button type="submit" className="r-btn" disabled={!trimmed || !vehicleId || create.isPending}>
            {create.isPending ? 'Creating…' : 'Create read key'}
          </button>
          {!vehicleId && <p className="r-note">Connect a vehicle first.</p>}
        </form>
      )}

      {keys.isLoading ? <p className="r-note" role="status">Loading keys…</p>
        : keys.isError ? <p className="r-form-error" role="alert">Keys did not load.</p>
          : active.length === 0 ? <p className="r-note">No active keys.</p>
            : (
              <ul className="r-api-keys" aria-label="Active keys">
                {active.map(key => (
                  <li key={key.id}>
                    <strong>{key.name}</strong>
                    <span className="r-trow-sub">{rApiKeyLine(key)}</span>
                    {confirming === key.id ? (
                      <>
                        <button type="button" className="r-btn" disabled={revoke.isPending} onClick={() => revoke.mutate(key.id)}>
                          {revoke.isPending ? 'Revoking…' : `Revoke ${key.name}`}
                        </button>
                        <button type="button" className="r-tablelink" onClick={() => setConfirming(null)}>Keep it</button>
                      </>
                    ) : (
                      <button type="button" className="r-tablelink" onClick={() => setConfirming(key.id)}>Revoke</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
      {message && <p className={message.error ? 'r-form-error' : 'r-form-ok'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </section>
  );
}
