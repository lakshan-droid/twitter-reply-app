// What our posts look like: the formats, the character of the company account, and its mix of content.
import { BRAND_HANDLE } from '../heyopen.mjs';

/** visual: needs something made by hand first. `concept` then says exactly what to make. */
export const FORMATS = {
  line: { name: 'One-liner', how: 'one to three short sentences that work alone, without a picture' },
  creative: { name: 'Static picture', visual: true, how: 'one picture our team can make in an hour. "concept" says exactly what is in it and every word written on it. "text" is a short caption that does not explain the joke' },
  video: { name: 'Short video', visual: true, how: 'under 20 seconds, made with a phone, a screen recording or an AI video tool. "concept" says what happens from the first second to the last. "text" is a short caption' },
  quote: { name: 'Quote post', how: 'only when the source is a post on X. Readers see that post under ours, so "text" reacts to it. Never insult the author' },
  hijack: { name: 'Trend hijack', how: 'takes the format or running joke of a trend that has nothing to do with AI and does it our way. People must recognise the trend at once' },
  founder: { name: 'Founder post', how: 'one opinion or observation of a person, told plainly. Only for the account of a person' },
};
export const FORMAT_RULES = `Formats, choose the one that makes the idea strongest:
${Object.entries(FORMATS).map(([id, f]) => `- ${id}: ${f.how}.`).join('\n')}
"concept" is only for creative and video, in 2 to 4 plain sentences. Leave it empty for the others. In a concept, never show real people, logos of others or fake screenshots of real posts or chats.`;

const isCompany = (persona) => persona?.handle?.toLowerCase() === BRAND_HANDLE.toLowerCase();

/** The format the AI chose, unless it cannot work here: then it is a normal post. */
export function formatOf(raw, { persona, onX = false } = {}) {
  const concept = String(raw?.concept || '').replace(/\s+\n/g, '\n').trim().slice(0, 900);
  const format = Object.hasOwn(FORMATS, String(raw?.format)) ? raw.format : 'line';
  const works = FORMATS[format].visual ? concept.length >= 20 : format === 'quote' ? onX : format === 'founder' ? !isCompany(persona) : true;
  return works ? { format, concept: FORMATS[format].visual ? concept : '' } : { format: 'line', concept: '' };
}

/** What the company account posts, in shares of a hundred. */
export const MIX = {
  weird: { share: 25, name: 'Weird humour', how: 'an unhinged thought or a cultural meme. Most of the time not about AI at all' },
  rage: { share: 20, name: 'Friendly argument', how: 'starts a harmless argument people love to have, about habits, taste or how they use AI. Pick a side and sound sure of it' },
  roast: { share: 15, name: 'Roasting ourselves', how: 'we are the joke: the intern who runs this account, our tiny marketing department, our own posts' },
  video: { share: 15, name: 'Trending video, our way', how: 'the video or trend that is spreading today, done by us. Format video or hijack' },
  subtle: { share: 15, name: 'Product in the background', how: 'a funny everyday moment that only makes sense because people use many AI models. Never says what we sell' },
  opinion: { share: 5, name: 'Strong opinion', how: 'one clear opinion about AI that some people will disagree with' },
  product: { share: 5, name: 'The product', how: 'shows one thing people can do with HeyOpen today, without selling words' },
};

/** The kinds the account is most behind on, for the next n posts. `shown` holds the kinds of the last posts. */
export function dueKinds(shown, n) {
  const list = shown.filter((k) => Object.hasOwn(MIX, k));
  const out = [];
  while (out.length < n) {
    const behind = (id) => (MIX[id].share / 100) * (list.length + 1) - list.filter((k) => k === id).length;
    // Something else each time, as far as there are kinds.
    const next = Object.keys(MIX).filter((id) => out.length >= Object.keys(MIX).length || !out.includes(id)).sort((a, b) => behind(b) - behind(a))[0];
    out.push(next); list.push(next);
  }
  return out;
}

const COMPANY_STYLE = `How @${BRAND_HANDLE} behaves. This goes before the general advice about tone, and never before the hard rules:
Think like someone who lives on the internet, not like a social media department. The account has a small ego and is happy to be the meme.
- Before writing, ask: what is everyone laughing at? What is the most absurd way to look at this? What would an anonymous meme account post? Would people still like it without our logo? If only our logo makes it interesting, it is an advert: drop it.
- Lowercase, short, dry. Stop at the punchline. Never explain the joke, never add a moral, a summary or "what do you think?".
- With serious AI news, do not comment on the news. Find the petty, human, everyday side of the subject and joke about that.
- Films, games, sport, holidays, relationships, office life and food are as good as AI. When the source is not about AI, do not drag AI or us into it unless that is the joke.
- Teasing AI fans and AI habits is welcome, us included. Well-known AI names may appear as part of the culture ("people who say please to chatgpt"), never to say another product is worse.
- A joke must be obviously a joke. Nobody may read it as a real fact, number, customer or event.
- Never joke that we read chats, lose data, were hacked, or cannot pay people. Never about religion, party politics, war, tragedies, bodies, illness, or any group of people.`;

/** Extra rules when the company account is one of the writers. */
export const styleFor = (personas) => (personas.some(isCompany) ? `\n\n${COMPANY_STYLE}` : '');
export const companyIn = (personas) => personas.find(isCompany) || null;

/** An X link at the end of a post turns it into a quote post. */
export const LINK_LENGTH = 24;
