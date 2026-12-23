// Pictures and videos in a post on X, in the small shape the app shows. Only X's own media servers are allowed.
const KINDS = ['photo', 'video', 'animated_gif'];
const onX = (value) => {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' && /(^|\.)twimg\.com$/.test(u.hostname) && u.href.length <= 500 ? u.href : null;
  } catch {
    return null;
  }
};
const size = (n) => (Number(n) > 0 && Number(n) < 20_000 ? Math.round(Number(n)) : 0);

/** A sharp video that still loads quickly: the best one up to 2.5 Mbit/s, or else the smallest. */
function bestVideo(variants) {
  const list = (Array.isArray(variants) ? variants : []).filter((v) => v?.content_type === 'video/mp4' && onX(v.url)).sort((a, b) => Number(b.bit_rate || 0) - Number(a.bit_rate || 0));
  return (list.find((v) => Number(v.bit_rate || 0) <= 2_500_000) || list.at(-1))?.url;
}

/** X's media objects as `{ type, image, video?, w, h, alt }`, at most four. `image` is the picture, or a video's still. */
export const mediaFromX = (list) => cleanMedia((list || []).map((m) => ({ type: m.type, image: m.url || m.preview_image_url, video: bestVideo(m.variants), w: m.width, h: m.height, alt: m.alt_text })));

/** The same shape, checked. Also used for what a browser sends. */
export const cleanMedia = (list) => (Array.isArray(list) ? list : []).slice(0, 4).flatMap((m) => {
  const image = onX(m?.image);
  if (!KINDS.includes(m?.type) || !image) return [];
  const video = m.type === 'photo' ? null : onX(m.video);
  return [{ type: m.type, image, ...(video ? { video } : {}), w: size(m.w), h: size(m.h), alt: String(m.alt || '').slice(0, 1000) }];
});
