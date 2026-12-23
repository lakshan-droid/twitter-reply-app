import React, { useState } from 'react';
import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { ConnectedSites, EngineSettings, SiteAccount } from '../types';
import { engine, sites as siteApi } from '../utils/engineClient';
import { connectXTokens, disconnectXAccount, labelXAccount, startXOAuth2Flow, XAccountStatus } from '../utils/xApiClient';
import { Avatar, errorText, platformInfo, Tag } from './FeedParts';
import { PersonasCard } from './PersonasCard';

const SITES = ['instagram', 'linkedin', 'reddit', 'tiktok', 'youtube', 'quora', 'bluesky', 'hackernews', 'producthunt'];

/** The app can post to these by itself. */
const CONNECTABLE = ['linkedin', 'instagram', 'facebook', 'threads', 'tiktok', 'youtube', 'bluesky'];

interface AccountsPanelProps {
  isAdmin: boolean;
  linked: ConnectedSites | null;
  onLinked: () => Promise<void>;
  status: XAccountStatus | null | undefined;
  settings: Pick<EngineSettings, 'defaultXAccount' | 'siteAccounts'> | null;
  onStatus: (status: XAccountStatus) => void;
  onConnected: (username: string) => void;
  onSettings: () => Promise<void>;
  onNotify: (message: string) => void;
}

const AccountRow: React.FC<{ platform: string; name: string; label: string; tag: React.ReactNode; editable: boolean; onLabel?: (label: string) => Promise<void>; onRemove: () => Promise<void>; children?: React.ReactNode }> = ({ platform, name, label, tag, editable, onLabel, onRemove, children }) => {
  const [text, setText] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const site = platformInfo(platform);
  return (
    <li className="ac-row">
      <Avatar name={site.name} mark={site.mark} color={site.color} size="small" />
      {text === null ? (
        <span className="ac-name"><strong>{name}</strong><small>{site.name}{label && ` · ${label}`}</small></span>
      ) : (
        <form className="ac-name ac-edit" onSubmit={(e) => { e.preventDefault(); void onLabel?.(text).then(() => setText(null)); }}>
          <input autoFocus maxLength={40} aria-label={`Description for ${name}`} placeholder="For example: Main company" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="fx-pill">Save</button>
        </form>
      )}
      {tag}
      {editable && (asking ? (
        <>
          <button type="button" className="fx-pill danger" onClick={() => void onRemove().then(() => setAsking(false))}>Remove</button>
          <button type="button" className="fx-pill ghost" onClick={() => setAsking(false)}>Keep</button>
        </>
      ) : (
        <>
          {children}
          {onLabel && <button type="button" className="fx-icon" aria-label={`Edit the description of ${name}`} title="Edit description" onClick={() => setText(text === null ? label : null)}><Pencil size={15} /></button>}
          <button type="button" className="fx-icon" aria-label={`Remove ${name}`} title="Remove" onClick={() => setAsking(true)}><Trash2 size={15} /></button>
        </>
      ))}
    </li>
  );
};

export const AccountsPanel: React.FC<AccountsPanelProps> = ({ isAdmin, linked, onLinked, status, settings, onStatus, onConnected, onSettings, onNotify }) => {
  const [site, setSite] = useState('instagram');
  const [handle, setHandle] = useState('');
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [bluesky, setBluesky] = useState<{ handle: string; password: string; accountId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const xs = status?.connectedAccounts || [];
  const sites = settings?.siteAccounts || [];
  const first = xs.find((a) => `@${a.username}`.toLowerCase() === settings?.defaultXAccount.toLowerCase()) || xs[0];

  const run = async (step: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await step();
      if (done) onNotify(done);
    } catch (err) {
      onNotify(errorText(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  const quiet = (p: Promise<void>) => void p.catch(() => {});
  const connect = (platform: string, accountId?: string) => {
    if (platform === 'bluesky') { setBluesky({ handle: '', password: '', accountId }); return; }
    quiet(run(async () => {
      const { authUrl } = await siteApi.connect({ platform, accountId });
      if (authUrl) window.location.href = authUrl; else await onLinked();
    }, ''));
  };
  const saveSites = (next: SiteAccount[], done: string) => run(async () => { await engine.updateSettings({ siteAccounts: next }); await onSettings(); }, done);

  return (
    <>
      <section className="ac-card" aria-label="X accounts">
        <header>
          <div><h3>X accounts</h3><p>Choose one of these for each reply. The default is picked first.</p></div>
          {isAdmin && <button type="button" className="fx-pill" disabled={busy} onClick={() => quiet(run(async () => { window.location.href = (await startXOAuth2Flow()).authUrl; }, ''))}><Plus size={15} /> Add X account</button>}
        </header>
        {xs.length === 0 && <p className="ac-empty">No X account is connected yet.</p>}
        <ul>
          {xs.map((a) => (
            <AccountRow key={a.username} platform="x" name={`@${a.username}`} label={a.label || ''} editable={isAdmin} tag={a === first && <Tag tone="green">Default</Tag>}
              onLabel={(label) => run(async () => onStatus(await labelXAccount(a.username, label)), 'Saved')}
              onRemove={() => run(async () => onStatus(await disconnectXAccount(a.username)), `Removed @${a.username}`)}>
              {a !== first && <button type="button" className="fx-pill ghost" disabled={busy} onClick={() => quiet(run(async () => { await engine.updateSettings({ defaultXAccount: `@${a.username}` }); await onSettings(); }, `@${a.username} is now the default`))}><Star size={13} /> Make default</button>}
            </AccountRow>
          ))}
        </ul>
        {isAdmin && (
          <>
            <p className="ac-hint">X connects the account you are signed in to on x.com. To add another one, switch to it on x.com first, then press Add X account.</p>
            <details>
              <summary>Connect with access tokens instead</summary>
              <form onSubmit={(e) => { e.preventDefault(); quiet(run(async () => { const r = await connectXTokens({ accessToken: token.trim(), accessTokenSecret: secret.trim() }); setToken(''); setSecret(''); onConnected(r.username); }, 'X account connected')); }}>
                <input type="password" autoComplete="off" required aria-label="X access token" placeholder="Access token" value={token} onChange={(e) => setToken(e.target.value)} />
                <input type="password" autoComplete="off" required aria-label="X access token secret" placeholder="Access token secret" value={secret} onChange={(e) => setSecret(e.target.value)} />
                <button type="submit" className="fx-pill" disabled={busy}>Connect</button>
              </form>
            </details>
          </>
        )}
      </section>

      <PersonasCard isAdmin={isAdmin} handles={xs.map((a) => a.username)} onNotify={onNotify} />

      <section className="ac-card" aria-label="LinkedIn, Instagram and more">
        <header><div><h3>LinkedIn, Instagram and more</h3><p>Connect the company's accounts once. Approved posts from New Post then go out by themselves.</p></div></header>
        {linked && !linked.ready && <p className="ac-empty">{isAdmin ? 'To turn this on, create an account on zernio.com, make an API key there, and add it as ZERNIO_API_KEY where the app is hosted.' : 'An Admin has to turn this on first.'}</p>}
        {linked?.ready && linked.accounts.length === 0 && <p className="ac-empty">No account is connected yet.</p>}
        <ul>
          {linked?.accounts.map((a) => (
            <AccountRow key={a.id} platform={a.platform} name={a.name} label="" editable={isAdmin} tag={<Tag tone={a.ready ? 'green' : 'amber'}>{a.ready ? 'Connected' : 'Sign in again'}</Tag>}
              onRemove={() => run(async () => { await siteApi.remove(a.id); await onLinked(); }, `Removed ${a.name}`)}>
              {!a.ready && <button type="button" className="fx-pill ghost" disabled={busy} onClick={() => connect(a.platform, a.id)}>Connect again</button>}
            </AccountRow>
          ))}
        </ul>
        {isAdmin && linked?.ready && (
          <>
            <div className="ac-sites">
              {CONNECTABLE.map((s) => <button key={s} type="button" className="fx-pill ghost" disabled={busy} onClick={() => connect(s)}><i style={{ background: platformInfo(s).color }} aria-hidden="true">{platformInfo(s).mark}</i>{platformInfo(s).name}</button>)}
            </div>
            {bluesky && (
              <form onSubmit={(e) => { e.preventDefault(); quiet(run(async () => { await siteApi.connect({ platform: 'bluesky', handle: bluesky.handle, appPassword: bluesky.password, accountId: bluesky.accountId }); setBluesky(null); await onLinked(); }, 'Bluesky account connected')); }}>
                <input autoFocus required aria-label="Bluesky handle" placeholder="name.bsky.social" value={bluesky.handle} onChange={(e) => setBluesky({ ...bluesky, handle: e.target.value })} />
                <input type="password" autoComplete="off" required aria-label="Bluesky app password" placeholder="App password" value={bluesky.password} onChange={(e) => setBluesky({ ...bluesky, password: e.target.value })} />
                <button type="submit" className="fx-pill" disabled={busy}>Connect</button>
                <button type="button" className="fx-pill ghost" onClick={() => setBluesky(null)}>Cancel</button>
              </form>
            )}
            <p className="ac-hint">{bluesky ? 'Make an app password in Bluesky under Settings, Privacy and security. Do not use your normal password.' : 'You sign in on the site itself. Instagram needs a Business or Creator account. Zernio may charge for each connected account.'}</p>
          </>
        )}
      </section>

      <section className="ac-card" aria-label="Accounts used by hand">
        <header><div><h3>Accounts used by hand</h3><p>For Reddit, Quora and replies on other sites. The app copies the approved text and opens the post, and you paste it from the account you chose.</p></div></header>
        {sites.length === 0 && <p className="ac-empty">No accounts added yet.</p>}
        <ul>
          {sites.map((a) => (
            <AccountRow key={`${a.platform}:${a.handle}`} platform={a.platform} name={a.handle} label={a.label} editable={isAdmin} tag={<Tag>Paste by hand</Tag>}
              onLabel={(label) => saveSites(sites.map((s) => (s === a ? { ...s, label } : s)), 'Saved')}
              onRemove={() => saveSites(sites.filter((s) => s !== a), `Removed ${a.handle}`)} />
          ))}
        </ul>
        {isAdmin && (
          <form onSubmit={(e) => { e.preventDefault(); quiet(saveSites([...sites, { platform: site, handle: handle.trim(), label: '' }], `Added ${handle.trim()}`).then(() => setHandle(''))); }}>
            <select aria-label="Site" value={site} onChange={(e) => setSite(e.target.value)}>{SITES.map((s) => <option key={s} value={s}>{platformInfo(s).name}</option>)}</select>
            <input required maxLength={60} aria-label="Account name" placeholder="Account name, like @heyopen" value={handle} onChange={(e) => setHandle(e.target.value)} />
            <button type="submit" className="fx-pill" disabled={busy || !settings || !handle.trim()}><Plus size={15} /> Add account</button>
          </form>
        )}
      </section>
    </>
  );
};
