import React, { useEffect, useState } from 'react';
import { Persona } from '../types';
import { personas as api } from '../utils/engineClient';
import { Avatar, errorText, platformInfo, Tag } from './FeedParts';

const FIELDS: { key: 'name' | 'role' | 'voice' | 'topics' | 'avoid' | 'facts' | 'examples'; label: string; hint: string; max: number; rows: number }[] = [
  { key: 'name', label: 'Name', hint: '', max: 80, rows: 1 },
  { key: 'role', label: 'Who they are', hint: 'Their role and what they are known for.', max: 300, rows: 2 },
  { key: 'voice', label: 'How they talk', hint: 'Tone, length, emoji, words they like.', max: 1000, rows: 3 },
  { key: 'topics', label: 'Topics', hint: 'Used to choose the account for a post.', max: 600, rows: 2 },
  { key: 'avoid', label: 'Avoid', hint: '', max: 600, rows: 2 },
  { key: 'facts', label: 'True facts the AI may use', hint: 'One per line. The AI may not claim any other personal story.', max: 1500, rows: 3 },
  { key: 'examples', label: 'Posts that sound right', hint: 'Paste a few real ones, with an empty line between them.', max: 3000, rows: 6 },
];

const PersonaRow: React.FC<{ persona: Persona; isAdmin: boolean; onSaved: (p: Persona) => void; onNotify: (message: string) => void }> = ({ persona, isAdmin, onSaved, onNotify }) => {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(persona);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onSaved((await api.save(form)).persona);
      onNotify(`Saved the persona of ${form.name || `@${form.handle}`}`);
      setOpen(false);
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const x = platformInfo('x');
  return (
    <li>
      <div className="ac-row">
        <Avatar name={persona.name} mark={x.mark} color={x.color} size="small" />
        <span className="ac-name"><strong>{persona.name}</strong><small>@{persona.handle}{persona.role && ` · ${persona.role}`}</small></span>
        <Tag tone={persona.checked ? 'green' : 'amber'}>{persona.checked ? 'Checked' : persona.role ? 'First draft' : 'Not written yet'}</Tag>
        <button type="button" className="fx-pill ghost" aria-expanded={open} onClick={() => { setForm(persona); setOpen(!open); }}>{open ? 'Close' : isAdmin ? 'Edit' : 'View'}</button>
      </div>
      {open && (
        <form className="ps-form" onSubmit={(e) => void save(e)}>
          {FIELDS.map((f) => (
            <label key={f.key}>
              <b>{f.label}</b>{f.hint && <small>{f.hint}</small>}
              <textarea rows={f.rows} maxLength={f.max} readOnly={!isAdmin} required={f.key === 'role' || f.key === 'voice'} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            </label>
          ))}
          {isAdmin && <button type="submit" className="fx-pill" disabled={busy}>{persona.checked ? 'Save' : 'Save as checked'}</button>}
        </form>
      )}
    </li>
  );
};

/** Who each X account is and how it talks. */
export const PersonasCard: React.FC<{ isAdmin: boolean; handles: string[]; onNotify: (message: string) => void }> = ({ isAdmin, handles, onNotify }) => {
  const [list, setList] = useState<Persona[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void api.list().then((r) => setList(r.personas)).catch((err) => setError(errorText(err))); }, []);
  const has = new Set((list || []).map((p) => p.handle.toLowerCase()));
  const all = list && [...list, ...handles.filter((h) => !has.has(h.toLowerCase())).map((h) => ({ handle: h, name: `@${h}`, role: '', voice: '', topics: '', avoid: '', facts: '', examples: '', checked: false }))];
  return (
    <section className="ac-card" aria-label="Personas">
      <header><div><h3>Personas</h3><p>How the AI should sound for each X account. The person behind the account should check theirs.</p></div></header>
      {error && <p className="ac-empty">{error}</p>}
      <ul className="ps-list">
        {all?.map((p) => <PersonaRow key={p.handle.toLowerCase()} persona={p} isAdmin={isAdmin} onNotify={onNotify} onSaved={(next) => setList(all.map((o) => (o.handle.toLowerCase() === next.handle.toLowerCase() ? next : o)))} />)}
      </ul>
    </section>
  );
};
