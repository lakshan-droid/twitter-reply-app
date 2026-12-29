import React from 'react';
import { TweetPost } from '../types';
import { suggestion, SuggestionCard, useKept } from './SuggestionCard';

/** The reply suggestions for one post. Give it a new `key` for every new set. */
export const SuggestedReplies: React.FC<{ post: TweetPost; disabled: boolean; onUse: (text: string) => void }> = ({ post, disabled, onUse }) => {
  const [items, setItems] = useKept(`reply:${post.id}:${post.aiGeneratedAt || ''}`, post.aiSuggestions.map((s, i) => suggestion(s, post.aiStyles?.[i])));
  return (
    <>
      {items.map((item, i) => (
        <SuggestionCard key={i} item={item} kind="reply" title={`Reply ${i + 1}`} account={post.aiAccount || ''} url={post.tweetUrl} source={post.text} disabled={disabled}
          others={items.filter((_, n) => n !== i).map((x) => x.text)} onChange={(update) => setItems((list) => list.map((x, n) => (n === i ? update(x) : x)))}>
          <button type="button" className="fx-pill" disabled={disabled || !item.text.trim()} onClick={() => onUse(item.text.trim())}>Use this reply</button>
        </SuggestionCard>
      ))}
    </>
  );
};
