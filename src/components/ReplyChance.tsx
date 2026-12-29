import React from 'react';
import { ArrowRight, Check, Minus, Star } from 'lucide-react';
import { ReplyChance, TweetPost } from '../types';
import { chanceOf } from '../utils/engineClient';
import { timeAgoLabel } from '../utils/postTime';
import { PostMedia } from './PostMedia';

/** Same limits as backend/engine/opportunity.mjs and the agent. */
const level = (score: number) => (score >= 65 ? { tone: 'high', word: 'Reply now' } : score >= 40 ? { tone: 'mid', word: 'Good chance' } : { tone: 'low', word: 'Low chance' });

export const ReplyBadge: React.FC<{ chance?: ReplyChance }> = ({ chance }) => {
  if (!chance) return null;
  const { tone, word } = level(chance.score);
  return <span className={`rc-badge ${tone}`} title={chance.reasons.map((r) => r.text).join(' · ')}><b>{chance.score}</b> {word}</span>;
};

export const ReplyReasons: React.FC<{ chance: ReplyChance }> = ({ chance }) => (
  <ul className="rc-reasons">
    {chance.reasons.map((r) => <li key={r.text} className={r.good ? 'good' : ''}>{r.good ? <Check size={13} aria-label="Good" /> : <Minus size={13} aria-label="Against" />}{r.text}</li>)}
  </ul>
);

/** The free posts where a reply is most likely to be seen, best first. */
export const ReplyNowCard: React.FC<{ posts: TweetPost[]; chances: Record<string, ReplyChance>; onOpenPost: (id: number) => void; onSeeAll: () => void }> = ({ posts, chances, onOpenPost, onSeeAll }) => {
  const best = posts
    .flatMap((post) => { const chance = chanceOf(chances, post); return post.status === 'New' && chance && chance.score >= 40 ? [{ post, chance }] : []; })
    .sort((a, b) => b.chance.score - a.chance.score)
    .slice(0, 4);
  return (
    <section className="atlas-card rc-card" aria-label="Reply to these first">
      <header>
        <div>
          <h3>Reply to these first</h3>
          <p>Where a reply from us is most likely to be seen right now.</p>
        </div>
        <button type="button" className="atlas-link-btn" onClick={onSeeAll}>See all <ArrowRight size={13} /></button>
      </header>
      {best.length === 0
        ? <p className="rc-none">Nothing worth a quick reply right now. New posts show up here as they come in.</p>
        : <div className="rc-list">{best.map(({ post, chance }) => (
          <button key={post.id} type="button" onClick={() => onOpenPost(post.id)}>
            <ReplyBadge chance={chance} />
            <strong>{post.starred && <Star size={12} fill="currentColor" aria-label="Starred" />}{post.authorName}<small>{timeAgoLabel(post)}</small></strong>
            <span className="en-clip">{post.text}</span>
            <PostMedia post={post} preview />
            <ReplyReasons chance={{ ...chance, reasons: chance.reasons.slice(0, 3) }} />
            {post.aiAccount && <small className="rc-from">Drafts ready from {post.aiAccount}</small>}
          </button>
        ))}</div>}
    </section>
  );
};
