import React, { useState } from 'react';
import { EngineBudget, EngineSettings, EngineWorkerStatus } from '../types';
import { engine, EngineInsights } from '../utils/engineClient';
import { errorText } from './FeedParts';
import { Meter } from './EngineParts';

type Mode = EngineSettings['learningReads'];

const CHOICES: Array<{ id: Mode; name: string; text: string }> = [
  { id: 'off', name: 'Off', text: 'It only learns when someone fetches posts by hand.' },
  { id: 'follow', name: 'Follow up', text: 'Checks how posts we already have, and our own replies, turned out.' },
  { id: 'starred', name: 'Follow up + starred', text: 'Also finds new posts from starred accounts early.' },
];
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** How much the engine may read from X by itself in order to learn. */
export const LearningReadsCard: React.FC<{
  settings: EngineSettings | null; budget: EngineBudget | null; worker: EngineWorkerStatus | null; limits: EngineInsights['learningLimits'];
  isAdmin: boolean; onNotify: (msg: string) => void; onChanged: () => void;
}> = ({ settings, budget, worker, limits, isAdmin, onNotify, onChanged }) => {
  const [saving, setSaving] = useState<Mode | null>(null);
  if (!settings || !budget) return null;
  const mode = saving ?? settings.learningReads;

  const choose = async (next: Mode) => {
    if (next === mode) return;
    setSaving(next);
    try {
      await engine.updateSettings({ learningReads: next });
      onNotify(next === 'off' ? 'The engine stopped reading X by itself' : `The engine now learns from X, up to ${usd(limits[next])} a day`);
      await onChanged();
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="en-card lr-card">
      <h3>Learning from X</h3>
      {worker?.fullSchedule
        ? <p className="en-sub">The full schedule is on, so it already reads everything it needs. This choice counts when the schedule is paused.</p>
        : <p className="en-sub">The full schedule is paused to save money. The engine can still read the little it needs to keep learning.</p>}
      <div className="lr-choices" role="radiogroup" aria-label="Learning from X">
        {CHOICES.map((c) => (
          <label key={c.id} className={mode === c.id ? 'on' : ''}>
            <input type="radio" name="learning-reads" checked={mode === c.id} disabled={!isAdmin || saving !== null} onChange={() => void choose(c.id)} />
            <span><b>{c.name}</b><em>{c.id === 'off' ? 'Free' : `Up to ${usd(limits[c.id])} a day`}</em><small>{c.text}</small></span>
          </label>
        ))}
      </div>
      {mode !== 'off' && !worker?.fullSchedule && (
        <Meter value={budget.spentUsd} max={limits[mode]} label="Spent today">{usd(budget.spentUsd)} of {usd(limits[mode])} used today</Meter>
      )}
      {mode !== 'off' && !worker?.alive && <p className="lr-warn" role="status">The background worker is not running, so nothing is read right now.</p>}
      {!isAdmin && <p className="en-sub">Only Admins can change this.</p>}
    </section>
  );
};
