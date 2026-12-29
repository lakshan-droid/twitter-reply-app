import React from 'react';
import { PostFormat, Shape } from '../types';

export const FORMAT_NAMES: Record<PostFormat, string> = { line: 'One-liner', creative: 'Static picture', video: 'Short video', quote: 'Quote post', hijack: 'Trend hijack', founder: 'Founder post' };
/** A picture or video has to be made by hand before the post can go out. */
export const needsMaking = (shape: Shape) => shape.format === 'creative' || shape.format === 'video';

/** The text as it goes out: a quote post is a post on X that ends with the link of the original. */
export const outgoing = (text: string, shape: Shape, url: string) => (shape.format === 'quote' && url && !text.includes(url) ? `${text.trim()}\n${url}` : text);

/** What to make for a picture or video post. */
export const Concept: React.FC<Shape> = ({ format, concept }) => (concept ? (
  <div className="cp-box"><b>{format === 'video' ? 'The video to make' : 'The picture to make'}</b><p>{concept}</p></div>
) : null);
