import { OwnPost, PostMedia } from '../types';
import { sites } from './engineClient';

const MB = 1024 * 1024;

/** What each site accepts. The server has the same rules (backend/engine/zernio.mjs) and decides. */
export const SITES: Record<string, { name: string; limit: number; images: number; imageMb: number; videoMb: number; media?: boolean; title?: boolean }> = {
  linkedin: { name: 'LinkedIn', limit: 3000, images: 20, imageMb: 8, videoMb: 500 },
  instagram: { name: 'Instagram', limit: 2200, images: 20, imageMb: 8, videoMb: 300, media: true },
  facebook: { name: 'Facebook', limit: 10000, images: 10, imageMb: 4, videoMb: 500 },
  threads: { name: 'Threads', limit: 500, images: 20, imageMb: 8, videoMb: 500 },
  tiktok: { name: 'TikTok', limit: 2200, images: 35, imageMb: 8, videoMb: 500, media: true },
  youtube: { name: 'YouTube', limit: 5000, images: 0, imageMb: 0, videoMb: 500, media: true, title: true },
  bluesky: { name: 'Bluesky', limit: 300, images: 4, imageMb: 8, videoMb: 50 },
};
const X_LIMIT = 280;

/** Length the way X counts it: a link is 23, an emoji 2, and so is a letter outside the Latin-like scripts. Same as postLength() on the server. */
export function postLength(text: string): number {
  let n = 0;
  const rest = text.normalize('NFC').replace(/https?:\/\/\S+/gi, () => { n += 23; return ''; });
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) n += 2;
    else for (const ch of segment) { const c = ch.codePointAt(0)!; n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2; }
  }
  return n;
}

export function charsLeft(platform: string, text: string): number {
  if (platform === 'x') return X_LIMIT - postLength(text);
  const used = platform === 'bluesky' ? [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length : text.length;
  return (SITES[platform]?.limit ?? X_LIMIT) - used;
}

/** What still has to change before this can go to that site, or null. Length is shown by the counter. */
export function siteProblem(platform: string, media: PostMedia[], title: string): string | null {
  if (platform === 'x') return media.length ? 'Pictures and videos cannot go to X from here yet. Remove them or leave X out.' : null;
  const site = SITES[platform];
  if (!site) return null;
  const videos = media.filter((m) => m.type === 'video');
  const images = media.filter((m) => m.type === 'image');
  if (site.media && !media.length) return `${site.name} needs ${site.images ? 'a picture or a video' : 'a video'}.`;
  if (videos.length > 1 || (videos.length && images.length)) return 'Use either pictures or one video.';
  if (images.length > site.images) return site.images ? `${site.name} takes up to ${site.images} pictures.` : `${site.name} needs a video.`;
  if (images.some((m) => m.size > site.imageMb * MB)) return `${site.name} takes pictures up to ${site.imageMb} MB.`;
  if (videos.some((m) => m.size > site.videoMb * MB)) return `${site.name} takes videos up to ${site.videoMb} MB.`;
  if (site.title && !title.trim()) return `${site.name} needs a title.`;
  return null;
}

export const FILE_TYPES = 'image/jpeg,image/png,video/mp4,video/quicktime';

/** Small files go through our server, large ones straight to storage. */
export async function uploadFile(file: File): Promise<PostMedia> {
  if (!FILE_TYPES.split(',').includes(file.type)) throw new Error('Use a JPG or PNG picture, or an MP4 or MOV video.');
  if (file.type.startsWith('image/') && file.size > 8 * MB) throw new Error('Pictures can be up to 8 MB.');
  if (file.size > 500 * MB) throw new Error('Videos can be up to 500 MB.');
  if (file.size <= 4 * MB) return (await sites.file(file)).media;
  const { id, uploadUrl } = await sites.upload({ contentType: file.type, size: file.size });
  const sent = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null);
  if (!sent?.ok) throw new Error('This large file could not be uploaded. Try one under 4 MB.');
  return (await sites.uploadDone({ id, contentType: file.type, size: file.size })).media;
}

export const siteLabel = (post: Pick<OwnPost, 'platform'>) => SITES[post.platform]?.name || 'X';
