import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, Check, Pencil, Plus, Send, Trash2, X } from 'lucide-react';
import { brain, BrainMessage, BrainNote, BrainNoteInput, BrainNoteKind, BrainOverview } from '../utils/engineClient';

const KINDS: BrainNoteKind[] = ['Focus', 'Avoid', 'Style', 'Context'];
const STARTERS = [
  'What have you learned so far?',
  'Which post types take off most, and which should we skip?',
  'What should we reply to right now, and why?',
  'What did you miss recently?',
];
const TOOL_LABELS: Record<string, string> = {
  search_posts: 'stored posts', get_hot_posts: 'hot posts', get_post: 'a post', get_post_history: 'post history', find_similar_posts: 'similar posts',
  get_account_profile: 'account profile', search_news: 'news', get_patterns: 'daily patterns', get_budget: 'read budget',
  get_agent_decisions: 'agent decisions', get_learning: 'learning results',
};
const column: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 };
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
const muted: React.CSSProperties = { fontSize: 12, color: 'var(--muted)' };
const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 13, padding: '9px 11px', borderRadius: 10, border: '1px solid var(--line)', background: 'transparent', color: 'inherit', resize: 'vertical' };
const pct = (value: number | null | undefined) => (value == null ? '—' : `${Math.round(value * 100)}%`);
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/** Plain text with clickable links; the answer is never rendered as HTML. */
const Linked: React.FC<{ text: string }> = ({ text }) => (
  <>{text.split(/(https?:\/\/[^\s<>()"]*[^\s<>()".,;:!?])/g).map((part, i) => (i % 2
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--coral)' }}>{part}</a> : part))}</>
);

const NoteForm: React.FC<{ initial: BrainNoteInput; busy: boolean; onSave: (note: BrainNoteInput) => void; onCancel: () => void }> = ({ initial, busy, onSave, onCancel }) => {
  const [note, setNote] = useState(initial);
  return (
    <form style={column} onSubmit={(e) => { e.preventDefault(); onSave(note); }}>
      <textarea aria-label="Note" required maxLength={500} rows={3} style={field} value={note.text} autoFocus
        placeholder="For example: prioritize posts about AI memory" onChange={(e) => setNote({ ...note, text: e.target.value })} />
      <div style={row}>
        <select aria-label="Kind" value={note.kind} onChange={(e) => setNote({ ...note, kind: e.target.value as BrainNoteKind })}>
          {KINDS.map((kind) => <option key={kind}>{kind}</option>)}
        </select>
        <label style={{ ...muted, ...row }}>Until <input type="date" value={note.expiresOn} min={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setNote({ ...note, expiresOn: e.target.value })} /></label>
        <button type="submit" className="btn" disabled={busy || !note.text.trim()}><Check size={13} /> Save</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
};

export const BrainView: React.FC<{ onNotify: (message: string) => void }> = ({ onNotify }) => {
  const [data, setData] = useState<BrainOverview | null>(null);
  const [messages, setMessages] = useState<BrainMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const next = await brain.overview();
      setData(next);
      setMessages(next.messages);
      setError('');
    } catch (err) { setError(errorText(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [messages, pending]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || pending) return;
    setPending(message);
    setDraft('');
    setError('');
    try {
      const result = await brain.ask(message);
      setMessages((previous) => [...previous, ...result.messages]);
      setData((previous) => previous && { ...previous, usage: result.usage });
    } catch (err) {
      // Keep the words the Admin typed so nothing is lost.
      setDraft((current) => current || message);
      setError(errorText(err));
    } finally { setPending(null); }
  };

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      const done = await work();
      const next = await brain.overview();
      setData(next);
      setEditing(null);
      onNotify(done);
    } catch (err) { onNotify(errorText(err)); }
    finally { setBusy(false); }
  };
  const saveNote = (note: BrainNoteInput) => void act(async () => { await brain.addNote(note); return 'Saved. The brain uses this from now on.'; });

  const notes = data?.notes ?? [];
  const learning = data?.learning;
  const types = learning?.postTypes;
  const latest = learning?.days.find((day) => day.auc != null);
  const isSaved = (text: string) => notes.some((note) => !note.expired && note.text === text);

  const renderNote = (note: BrainNote) => (editing === note.id
    ? <NoteForm key={note.id} busy={busy} initial={{ kind: note.kind, text: note.text, expiresOn: note.expired ? '' : note.expiresAt?.slice(0, 10) ?? '' }}
      onCancel={() => setEditing(null)} onSave={(next) => void act(async () => { await brain.updateNote(note.id, next); return 'Note updated'; })} />
    : <div key={note.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, opacity: note.expired ? 0.55 : 1 }}>
      <div style={{ ...row, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <span className="cat-pill">{note.kind}</span>
        <span style={{ ...row, flexWrap: 'nowrap', gap: 4 }}>
          <button type="button" className="btn" aria-label={`Edit note: ${note.text}`} disabled={busy} onClick={() => setEditing(note.id)}><Pencil size={12} /></button>
          <button type="button" className="btn" aria-label={`Delete note: ${note.text}`} disabled={busy}
            onClick={() => void act(async () => { await brain.deleteNote(note.id); return 'Note deleted'; })}><Trash2 size={12} /></button>
        </span>
      </div>
      <div style={{ fontSize: 13, margin: '6px 0 2px', overflowWrap: 'anywhere' }}>{note.text}</div>
      <span style={muted}>{note.createdBy} · {new Date(note.createdAt).toLocaleDateString()}
        {note.expiresAt ? ` · ${note.expired ? 'ended' : 'until'} ${note.expiresAt.slice(0, 10)}` : ''}</span>
    </div>);

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start', width: '100%', minWidth: 0 }}>
      <section className="kpi-card" aria-label="Chat with the brain" style={{ ...column, flex: '2 1 460px', maxWidth: '100%', boxSizing: 'border-box', height: 'max(480px, calc(100vh - 210px))' }}>
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <strong style={row}><Brain size={17} /> Talk to the Brain</strong>
          <div style={row}>
            {data && <span style={muted}>${data.usage.costUsd.toFixed(2)} of ${data.usage.limitUsd.toFixed(2)} today</span>}
            <button type="button" className="btn" disabled={Boolean(pending) || !messages.length}
              onClick={() => void brain.newChat().then(() => { setMessages([]); setError(''); }).catch((err) => onNotify(errorText(err)))}><Plus size={13} /> New chat</button>
          </div>
        </div>
        <div ref={scroller} role="log" aria-live="polite" style={{ ...column, flex: 1, overflowY: 'auto', paddingRight: 4 }}>
          {!messages.length && !pending && <div style={{ ...column, margin: 'auto 0' }}>
            <p style={{ margin: 0 }}>Ask what I have learned, or tell me what matters to the team. I answer from the posts, results and news we have stored.</p>
            <div style={row}>{STARTERS.map((text) => <button type="button" key={text} className="btn" disabled={!data?.configured} onClick={() => void send(text)}>{text}</button>)}</div>
          </div>}
          {messages.map((message) => (
            <div key={message.id} style={message.role === 'user'
              ? { alignSelf: 'flex-end', maxWidth: '82%', padding: '9px 13px', borderRadius: 14, border: '1px solid var(--line)', background: 'color-mix(in srgb, var(--coral) 10%, transparent)' }
              : { ...column, gap: 8, maxWidth: '92%' }}>
              <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, lineHeight: 1.55 }}><Linked text={message.text} /></div>
              {message.role === 'brain' && message.tools.length > 0 && <span style={muted}>Checked: {message.tools.map((tool) => TOOL_LABELS[tool] ?? tool).join(', ')}</span>}
              {message.proposedNotes.filter((note, i) => !dismissed.has(`${message.id}:${i}:${note.text}`)).map((note) => {
                const index = message.proposedNotes.indexOf(note);
                return <div key={index} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: 13, marginBottom: 8, overflowWrap: 'anywhere' }}><span className="cat-pill">{note.kind}</span> {note.text}{note.expiresOn ? ` (until ${note.expiresOn})` : ''}</div>
                  {isSaved(note.text) ? <span style={{ ...muted, ...row }}><Check size={13} /> Saved</span> : <div style={row}>
                    <button type="button" className="btn" disabled={busy} onClick={() => saveNote(note)}><Check size={13} /> Save note</button>
                    <button type="button" className="btn" onClick={() => setDismissed((previous) => new Set(previous).add(`${message.id}:${index}:${note.text}`))}><X size={13} /> Dismiss</button>
                  </div>}
                </div>;
              })}
            </div>
          ))}
          {pending && <>
            <div style={{ alignSelf: 'flex-end', maxWidth: '82%', padding: '9px 13px', borderRadius: 14, border: '1px solid var(--line)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14 }}>{pending}</div>
            <span style={muted}>Looking through the data… this can take a minute.</span>
          </>}
        </div>
        {error && <div role="alert" style={{ color: 'var(--coral)', fontSize: 13 }}>{error} {!data && <button type="button" className="btn" onClick={() => void load()}>Retry</button>}</div>}
        {data && !data.configured && <div style={muted}>Chat needs an AI key on the server (OPENLEDGER_API_KEY, OPENROUTER_API_KEY or ANTHROPIC_API_KEY). Notes work without one.</div>}
        <form style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
          <textarea aria-label="Message the brain" rows={2} maxLength={4000} style={{ ...field, resize: 'none' }} value={draft} disabled={!data?.configured}
            placeholder="Ask a question or teach me something" onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
          <button type="submit" className="btn" aria-label="Send" disabled={!data?.configured || Boolean(pending) || !draft.trim()}><Send size={15} /></button>
        </form>
      </section>

      <div style={{ ...column, flex: '1 1 290px', gap: 16 }}>
        <section className="kpi-card" style={column} aria-label="What you taught it">
          <div style={{ ...row, justifyContent: 'space-between' }}><strong>What you taught it</strong>
            <button type="button" className="btn" disabled={!data} onClick={() => setEditing('new')}><Plus size={13} /> Add note</button></div>
          {editing === 'new' && <NoteForm busy={busy} initial={{ kind: 'Focus', text: '', expiresOn: '' }} onSave={saveNote} onCancel={() => setEditing(null)} />}
          {data && !notes.length && editing !== 'new' && <span style={muted}>Nothing yet. Notes guide which posts it picks, how replies sound and its nightly playbook. They do not change the viral chance.</span>}
          {notes.map(renderNote)}
        </section>

        <section className="kpi-card" style={column} aria-label="What it learned">
          <strong>What it learned</strong>
          {learning && <>
            <span style={{ fontSize: 13 }}>{learning.totals.posts.toLocaleString()} posts stored, {learning.totals.labelled.toLocaleString()} with a known outcome, {learning.totals.viral.toLocaleString()} went viral.</span>
            <span style={{ fontSize: 13 }}>{learning.model.id ? `Model #${learning.model.id}, trained on ${Number(learning.model.samples).toLocaleString()} examples.` : 'Still on the starting model until enough outcomes are known.'}
              {latest ? ` Caught ${pct(latest.earlyCatchRate)} of viral posts within 30 minutes on ${latest.day}.` : ''}</span>
            {learning.playbook?.untrusted_text?.summary && <span style={{ fontSize: 13 }}>Playbook v{learning.playbook.version}: {learning.playbook.untrusted_text.summary}</span>}
          </>}
          {!data?.workerAlive && data && <span style={muted}>The worker is offline, so nothing new is being read or learned right now.</span>}
        </section>

        <section className="kpi-card" style={column} aria-label="Post types">
          <strong>Post types, last 30 days</strong>
          {types && !types.types.length && <span style={muted}>No posts understood yet.</span>}
          {types && types.types.length > 0 && <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead><tr style={muted}><th style={{ textAlign: 'left' }}>Type</th><th style={{ textAlign: 'right' }}>Posts</th><th style={{ textAlign: 'right' }}>Went viral</th></tr></thead>
            <tbody>{types.types.map((type) => <tr key={type.type}><td style={{ padding: '4px 0' }}>{type.type}</td><td style={{ textAlign: 'right' }}>{type.posts}</td>
              <td style={{ textAlign: 'right' }} title={`${type.viral} of ${type.labelled} with a known outcome`}>{pct(type.viralRate)}</td></tr>)}</tbody>
          </table>}
          {types && types.waiting > 0 && <div style={row}><span style={muted}>{types.waiting.toLocaleString()} not read yet</span>
            <button type="button" className="btn" disabled={busy || !data?.configured} onClick={() => void act(async () => {
              const result = await brain.understand();
              return result.tagged ? `Understood ${result.tagged} more posts` : `Nothing to read${result.reason ? `: ${result.reason}` : ''}`;
            })}>{busy ? 'Working…' : 'Read 60 now'}</button></div>}
        </section>
      </div>
    </div>
  );
};
