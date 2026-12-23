import React from 'react';

/** Pieces shared by Engine Insights, Agent and Talk to the Brain. */

export const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);
export const count = (v: number | null | undefined) => Number(v ?? 0).toLocaleString();
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
/** "2026-12-22" as "22 Dec", without the time zone moving the day. */
export const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The one thing to know about the page, in a sentence. */
export const StatusCard: React.FC<{ tone: 'good' | 'wait' | 'warn'; icon: React.ReactNode; title: string; action?: React.ReactNode; children?: React.ReactNode }> = ({ tone, icon, title, action, children }) => (
  <section className={`en-status ${tone}`}>
    <span className="en-status-icon" aria-hidden="true">{icon}</span>
    <div className="en-status-text">
      <h3>{title}</h3>
      {children}
    </div>
    {action}
  </section>
);

export const Meter: React.FC<{ value: number; max: number; label: string; children: React.ReactNode }> = ({ value, max, label, children }) => {
  const share = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="en-meter">
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)}><i style={{ width: `${share}%` }} /></div>
      <small>{children}</small>
    </div>
  );
};

export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: Array<{ id: T; name: string; n?: number }>; value: T; onChange: (id: T) => void }) {
  return (
    <div className="en-tabs" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" aria-pressed={value === t.id} 
          onClick={(e) => { onChange(t.id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' }); }}>
          {t.name}{t.n ? <span>{t.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Names with a bar each, longest first as given. `value` is a share from 0 to 1. */
export const Bars: React.FC<{ rows: Array<{ key: string; name: React.ReactNode; note: string; value: number | null }> }> = ({ rows }) => {
  const top = Math.max(0.01, ...rows.map((r) => r.value ?? 0));
  return (
    <ul className="en-bars">
      {rows.map((r) => (
        <li key={r.key} title={r.note}>
          <span className="en-bar-name">{r.name}</span>
          <b>{pct(r.value)}</b>
          <span className="en-bar"><i style={{ width: `${((r.value ?? 0) / top) * 100}%` }} /></span>
          <small>{r.note}</small>
        </li>
      ))}
    </ul>
  );
};

export const Fold: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <details className="en-fold">
    <summary><b>{title}</b>{hint && <span>{hint}</span>}</summary>
    <div>{children}</div>
  </details>
);
