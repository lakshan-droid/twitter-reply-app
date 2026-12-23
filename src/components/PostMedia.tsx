import React, { useState } from 'react';
import { Play } from 'lucide-react';
import { TweetPost, XMedia } from '../types';

/** X serves a smaller copy of its pictures on request. */
const small = (url: string) => (url.includes('pbs.twimg.com/media/') && !url.includes('?') ? `${url}?name=small` : url);

const Video: React.FC<{ item: XMedia; link: string }> = ({ item, link }) => {
  const [failed, setFailed] = useState(false);
  const gif = item.type === 'animated_gif';
  if (!item.video || failed) {
    return (
      <a className="pm-still" href={link} target="_blank" rel="noreferrer">
        <img src={item.image} alt={item.alt || 'Video'} loading="lazy" referrerPolicy="no-referrer" />
        <span><Play size={14} fill="currentColor" aria-hidden="true" /> Watch on X</span>
      </a>
    );
  }
  return <video src={item.video} poster={item.image} aria-label={item.alt || 'Video'} controls={!gif} loop={gif} muted={gif} autoPlay={gif} playsInline preload="none" onError={() => setFailed(true)} />;
};

/** The pictures and videos of a post. `preview` is the small version for lists, where nothing plays. */
export const PostMedia: React.FC<{ post: Pick<TweetPost, 'media' | 'tweetUrl'>; preview?: boolean }> = ({ post, preview = false }) => {
  const [broken, setBroken] = useState<string[]>([]);
  const items = (post.media ?? []).filter((m) => !broken.includes(m.image));
  if (!items.length) return null;
  const drop = (m: XMedia) => setBroken((list) => [...list, m.image]);
  return (
    <div className={`pm-grid n${items.length}${preview ? ' preview' : ''}`}>
      {items.map((m) => (preview ? (
        <span key={m.image} className="pm-still">
          <img src={small(m.image)} alt={m.alt || (m.type === 'photo' ? 'Picture in the post' : 'Video in the post')} loading="lazy" referrerPolicy="no-referrer" onError={() => drop(m)} />
          {m.type !== 'photo' && <span><Play size={14} fill="currentColor" aria-hidden="true" /> {m.type === 'video' ? 'Video' : 'GIF'}</span>}
        </span>
      ) : m.type === 'photo' ? (
        <a key={m.image} href={m.image} target="_blank" rel="noreferrer" title="Open the full picture"><img src={m.image} alt={m.alt || 'Picture in the post'} loading="lazy" referrerPolicy="no-referrer" onError={() => drop(m)} /></a>
      ) : <Video key={m.image} item={m} link={post.tweetUrl} />))}
    </div>
  );
};
