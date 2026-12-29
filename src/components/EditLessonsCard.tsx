import React, { useState } from 'react';
import { PenLine, X } from 'lucide-react';
import { EditLessons } from '../types';
import { learning } from '../utils/engineClient';
import { errorText } from './FeedParts';

/** What the engine learned from how the team changes its drafts. */
export const EditLessonsCard: React.FC<{ edits: EditLessons; isAdmin: boolean; onNotify: (message: string) => void }> = ({ edits, isAdmin, onNotify }) => {
  const [data, setData] = useState(edits);
  const [busy, setBusy] = useState(false);
  const total = data.asWritten + data.changed + data.ownWords;
  const remove = async (rule: string) => {
    setBusy(true);
    try {
      setData((await learning.removeLesson(rule)).edits);
      onNotify('Removed. The AI will not follow it any more.');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="en-card">
      <h3>What it learned from your edits</h3>
      {total > 0
        ? <p className="en-sub">Of the last {total} replies and posts that started from AI drafts, {data.asWritten} went out as written, {data.changed} were changed and {data.ownWords} were written from scratch.</p>
        : <p className="en-sub">When someone changes an AI draft before it goes out, the engine compares the two and writes better drafts next time.</p>}
      {data.lessons.length === 0
        ? <p className="en-empty">No lessons yet. It needs {data.needed} changed or sent-back drafts, and the same change at least twice.</p>
        : <ul className="en-findings good">{data.lessons.map((l) => (
          <li key={l.account + l.rule}>
            <PenLine size={15} aria-hidden="true" />
            <span>{l.rule}<small>{l.account === 'all' ? 'All accounts' : l.account}, seen {l.seen} times</small></span>
            {isAdmin && <button type="button" className="el-remove" disabled={busy} aria-label={`Remove: ${l.rule}`} title="Remove this lesson" onClick={() => void remove(l.rule)}><X size={15} /></button>}
          </li>
        ))}</ul>}
    </section>
  );
};
