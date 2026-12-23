import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Brain, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { brain, BrainMessage, BrainNote, BrainNoteInput, BrainNoteKind, BrainOverview } from '../utils/engineClient';
import { errorText, Tag } from './FeedParts';
import { Bars, count, dayName, pct, Tabs } from './EngineParts';

const KINDS: Array<{ id: BrainNoteKind; hint: string; example: string }> = [
  { id: 'Focus', hint: 'Look for more of this', example: 'Put posts about AI memory first' },
  { id: 'Avoid', hint: 'Stay away from this', example: 'Do not reply to posts about crypto prices' },
  { id: 'Style', hint: 'How replies should sound', example: 'Keep replies under two sentences' },
  { id: 'Context', hint: 'A fact it should know', example: 'We launch the mobile app in January' },
];
const STARTERS = ['What have you learned so far?', 'What should we reply to right now?', 'Which posts should we skip?', 'What did you miss recently?'];
const TOOL_LABELS: Record<string, string> = {
  search_posts: 'stored posts', get_hot_posts: 'hot posts', get_post: 'a post', get_post_history: 'post history', find_similar_posts: 'similar posts',
  get_account_profile: 'account profile', search_news: 'news', get_patterns: 'daily patterns', get_budget: 'read budget',
  get_agent_decisions: 'agent decisions', get_learning: 'learning results', get_our_results: 'how our own posts did',
};
/** Plain text with clickable links; the answer is never rendered as HTML. */
const Linked: React.FC<{ text: string }> = ({ text }) => (
  <>{text.split(/(https?:\/\/[^\s<>()"]*[^\s<>()".,;:!?])/g).map((part, i) => (i % 2
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="en-link">{part}</a> : part))}</>
);

const NoteForm: React.FC<{ initial: BrainNoteInput; busy: boolean; onSave: (note: BrainNoteInput) => void; onCancel: () => void }> = ({ initial, busy, onSave, onCancel }) => {
  const [note, setNote] = useState(initial);
  const kind = KINDS.find((k) => k.id === note.kind) ?? KINDS[0];
  return (
    <form className="en-note-form" onSubmit={(e) => { e.preventDefault(); onSave(note); }}>
      <Tabs label="Kind of note" value={note.kind} onChange={(id) => setNote({ ...note, kind: id })} tabs={KINDS.map((k) => ({ id: k.id, name: k.id }))} />
      <small>{kind.hint}</small>
      <textarea aria-label="Note" required maxLength={500} rows={3} value={note.text} autoFocus placeholder={`For example: ${kind.example}`} onChange={(e) => setNote({ ...note, text: e.target.value })} />
      <label>Stop using it after (optional) <input type="date" value={note.expiresOn} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setNote({ ...note, expiresOn: e.target.value })} /></label>
      <div className="en-row">
        <button type="button" className="fx-pill ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="fx-pill" disabled={busy || !note.text.trim()}>Save</button>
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
  const [side, setSide] = useState<'notes' | 'knows'>('notes');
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
  useEffect(() => { if (messages.length || pending) scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [messages, pending]);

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
  const saveNote = (note: BrainNoteInput) => void act(async () => { await brain.addNote(note); return 'Saved. It uses this from now on.'; });

  const notes = data?.notes ?? [];
  const learning = data?.learning;
  const types = learning?.postTypes;
  const latest = learning?.days.find((day) => day.auc != null);
  const isSaved = (text: string) => notes.some((note) => !note.expired && note.text === text);

  const renderNote = (note: BrainNote) => (editing === note.id
    ? <li key={note.id}><NoteForm busy={busy} initial={{ kind: note.kind, text: note.text, expiresOn: note.expired ? '' : note.expiresAt?.slice(0, 10) ?? '' }}
      onCancel={() => setEditing(null)} onSave={(next) => void act(async () => { await brain.updateNote(note.id, next); return 'Note updated'; })} /></li>
    : <li key={note.id} className={note.expired ? 'ended' : ''}>
      <div>
        <Tag>{note.kind}</Tag>
        <button type="button" className="fx-icon" aria-label={`Edit note: ${note.text}`} disabled={busy} onClick={() => setEditing(note.id)}><Pencil size={14} /></button>
        <button type="button" className="fx-icon" aria-label={`Delete note: ${note.text}`} disabled={busy}
          onClick={() => void act(async () => { await brain.deleteNote(note.id); return 'Note deleted'; })}><Trash2 size={14} /></button>
      </div>
      <p>{note.text}</p>
      <small>{note.createdBy}, {new Date(note.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}
        {note.expiresAt ? `, ${note.expired ? 'ended' : 'until'} ${dayName(note.expiresAt.slice(0, 10))}` : ''}</small>
    </li>);

  return (
    <div className="en-brain">
      <section className="en-chat" aria-label="Chat with the brain">
        <header>
          <span className="fx-meta" title="Resets at midnight UTC">{data && `$${data.usage.costUsd.toFixed(2)} of $${data.usage.limitUsd.toFixed(2)} used today`}</span>
          {messages.length > 0 && <button type="button" className="fx-pill ghost" disabled={Boolean(pending)}
            onClick={() => void brain.newChat().then(() => { setMessages([]); setError(''); }).catch((err) => onNotify(errorText(err)))}><Plus size={14} /> New chat</button>}
        </header>
        <div ref={scroller} role="log" aria-live="polite" className="en-log">
          {!messages.length && !pending && <div className="en-hello">
            <span className="en-status-icon" aria-hidden="true"><Brain size={24} /></span>
            <h3>Ask me anything about our posts</h3>
            <p>I answer from the posts, results and news we have saved. You can also tell me what matters to the team, and I will remember it.</p>
            <div>{STARTERS.map((text) => <button type="button" key={text} disabled={!data?.configured} onClick={() => void send(text)}>{text}</button>)}</div>
          </div>}
          {messages.map((message) => (
            <div key={message.id} className={message.role === 'user' ? 'en-mine' : 'en-theirs'}>
              <div className="en-said"><Linked text={message.text} /></div>
              {message.role === 'brain' && message.tools.length > 0 && <small>Looked at {[...new Set(message.tools.map((tool) => TOOL_LABELS[tool] ?? tool.replace(/_/g, ' ')))].join(', ')}</small>}
              {message.proposedNotes.map((note, index) => !dismissed.has(`${message.id}:${index}:${note.text}`) && (
                <div key={index} className="en-propose">
                  <small>Shall I remember this? <Tag>{note.kind}</Tag></small>
                  <p>{note.text}{note.expiresOn ? ` (until ${dayName(note.expiresOn)})` : ''}</p>
                  {isSaved(note.text) ? <small><Check size={13} aria-hidden="true" /> Saved to your notes</small> : <div>
                    <button type="button" className="fx-pill" disabled={busy} onClick={() => saveNote(note)}>Remember it</button>
                    <button type="button" className="fx-pill ghost" onClick={() => setDismissed((previous) => new Set(previous).add(`${message.id}:${index}:${note.text}`))}>No thanks</button>
                  </div>}
                </div>
              ))}
            </div>
          ))}
          {pending && <>
            <div className="en-mine"><div className="en-said">{pending}</div></div>
            <p className="en-sub" role="status">Looking through our data. This can take a minute.</p>
          </>}
        </div>
        {error && <p role="alert" className="np-hint warn">{error} {!data && <button type="button" className="fx-pill ghost" onClick={() => void load()}>Try again</button>}</p>}
        {data && !data.configured && <p className="np-hint warn">Chat needs an AI key on the server (OPENLEDGER_API_KEY, OPENROUTER_API_KEY or ANTHROPIC_API_KEY). You can still add notes.</p>}
        <form className="en-ask" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
          <textarea aria-label="Message the brain" rows={2} maxLength={4000} value={draft} disabled={!data?.configured}
            placeholder="Ask a question or teach it something" onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
          <button type="submit" aria-label="Send" disabled={!data?.configured || Boolean(pending) || !draft.trim()}><ArrowUp size={18} /></button>
        </form>
      </section>

      <section className="en-card en-side">
        <Tabs label="Side panel" value={side} onChange={setSide} tabs={[{ id: 'notes', name: 'Your notes', n: notes.filter((n) => !n.expired).length }, { id: 'knows', name: 'What it knows' }]} />
        {side === 'notes' && <>
          <p className="en-sub">Notes guide which posts it picks and how replies sound. They do not change the viral chance.</p>
          {editing === 'new'
            ? <NoteForm busy={busy} initial={{ kind: 'Focus', text: '', expiresOn: '' }} onSave={saveNote} onCancel={() => setEditing(null)} />
            : <button type="button" className="fx-pill ghost" disabled={!data} onClick={() => setEditing('new')}><Plus size={14} /> Add a note</button>}
          {data && !notes.length && editing !== 'new' && <p className="en-empty">No notes yet.</p>}
          <ul className="en-notes">{notes.map(renderNote)}</ul>
        </>}
        {side === 'knows' && learning && <>
          {!data?.workerAlive && <p className="np-hint warn">The background worker is offline, so it is not learning anything new right now.</p>}
          <dl className="en-facts plain">
            <div><dd>{count(learning.totals.posts)}</dd><dt>posts read</dt></div>
            <div><dd>{count(learning.totals.viral)}</dd><dt>went viral</dt></div>
          </dl>
          <p className="en-sub">{latest ? `On ${dayName(latest.day)} it spotted ${pct(latest.earlyCatchRate)} of viral posts within 30 minutes.` : 'It is still collecting results before it can measure itself.'}</p>
          <h4>How often each type goes viral</h4>
          {types && !types.types.length && <p className="en-empty">It has not sorted any posts yet.</p>}
          {types && types.types.length > 0 && <Bars rows={types.types.map((type) => ({ key: type.type, name: type.type, value: type.viralRate, note: type.labelled ? `${count(type.viral)} of ${count(type.labelled)}` : 'no results yet' }))} />}
          {types && types.waiting > 0 && <div className="en-row"><small>{count(types.waiting)} posts not sorted yet</small>
            <button type="button" className="fx-pill ghost" disabled={busy || !data?.configured} title="Reads up to 60 posts and sorts them by type" onClick={() => void act(async () => {
              const result = await brain.understand();
              return result.tagged ? `Sorted ${result.tagged} more posts` : `Nothing to sort${result.reason ? `: ${result.reason}` : ''}`;
            })}>{busy ? 'Working…' : 'Sort 60 now'}</button></div>}
          {learning.playbook?.untrusted_text?.summary && <><h4>Its current plan</h4><p>{learning.playbook.untrusted_text.summary}</p></>}
        </>}
      </section>
    </div>
  );
};
