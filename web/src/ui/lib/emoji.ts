import { getLanguage, type Lang } from '../../i18n';

// Emoji names and keywords come from Unicode CLDR via emojibase, in the UI language, plus the
// GitHub shortcodes (:thumbsup:) that people type in any language. Loaded on first use.

export interface Emoji {
  unicode: string;
  label: string;
  group: number;
  shortcodes: string[];
  terms: string[];
}

export interface EmojiData {
  emojis: Emoji[];
  groups: { id: number; name: string }[];
  /** Hidden Emoji versions, undefined if support could not be detected. */
  unsupported?: string[];
}

const COMPONENT_GROUP = 2;

// One emoji per Emoji version that older fonts may lack, ZWJ sequences where a version only has those.
const VERSION_SAMPLES: Record<string, string> = {
  '12.1': '🧑‍🦰',
  '13': '🥲',
  '13.1': '😶‍🌫️',
  '14': '🫠',
  '15': '🫨',
  '15.1': '🙂‍↔️',
  '16': '🫩',
  '17': '🫪',
  '18': '🫫',
};

const REFERENCES = ['😀', '🦊', '🍕', '🚀'];

/** Whether `emoji` renders as one colored glyph; fonts without it show a box or split a sequence. */
function rendersAsEmoji(ctx: CanvasRenderingContext2D, emoji: string, width: number): boolean {
  if (ctx.measureText(emoji).width > width * 1.5) return false;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillText(emoji, 0, 0);
  const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 128 && Math.max(Math.abs(data[i] - data[i + 1]), Math.abs(data[i + 1] - data[i + 2])) > 40)
      return true;
  }
  return false;
}

/** Emoji versions this browser cannot display, e.g. Firefox's bundled font lags behind the system's. */
async function unsupportedVersions(): Promise<Set<string> | undefined> {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.canvas.width = ctx.canvas.height = 40;
  ctx.font = `32px ${getComputedStyle(document.body).fontFamily}`;
  ctx.textBaseline = 'top';
  await document.fonts.load(ctx.font, '😀');
  // A fresh browser may still be loading its emoji font, which would look like missing support.
  for (let attempt = 0; attempt < 10; attempt++) {
    // Text fonts such as DejaVu Sans draw some emojis like 😀 in black, so one colored reference suffices.
    const reference = REFERENCES.find(e => rendersAsEmoji(ctx, e, Infinity));
    if (reference) {
      const width = ctx.measureText(reference).width;
      return new Set(
        Object.entries(VERSION_SAMPLES)
          .filter(([, e]) => !rendersAsEmoji(ctx, e, width))
          .map(([v]) => v),
      );
    }
    await new Promise(r => setTimeout(r, 100));
  }
  // Without a reliable reference, e.g. with canvas fingerprinting protection, hide nothing.
  return undefined;
}

const baseHexcode = (hex: string) => hex.replace(/-FE0F/g, '');
const cache = new Map<Lang, Promise<EmojiData>>();

async function fetchData(lang: Lang) {
  const [compact, messages, shortcodes, versions, unsupported] = await Promise.all([
    lang === 'de' ? import('emojibase-data/de/compact.json') : import('emojibase-data/en/compact.json'),
    lang === 'de' ? import('emojibase-data/de/messages.json') : import('emojibase-data/en/messages.json'),
    import('emojibase-data/en/shortcodes/github.json'),
    import('emojibase-data/versions/emoji.json'),
    unsupportedVersions(),
  ]);
  const hidden = new Set(
    [...(unsupported ?? [])].flatMap(v => (versions.default as Record<string, string[]>)[v] ?? []).map(baseHexcode),
  );
  return {
    compact: compact.default.filter(e => !hidden.has(baseHexcode(e.hexcode))),
    messages: messages.default,
    shortcodes: shortcodes.default as Record<string, string | string[]>,
    unsupported: unsupported && [...unsupported],
  };
}

export function loadEmojis(): Promise<EmojiData> {
  const lang = getLanguage();
  let data = cache.get(lang);
  if (!data) {
    data = fetchData(lang).then(({ compact, messages, shortcodes, unsupported }) => {
      const emojis = compact
        .filter(e => e.group !== undefined && e.group !== COMPONENT_GROUP)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map(e => {
          const codes = shortcodes[e.hexcode] ?? [];
          const list = (Array.isArray(codes) ? codes : [codes]).map(c => c.toLowerCase());
          return {
            unicode: e.unicode,
            label: e.label,
            group: e.group!,
            shortcodes: list,
            terms: [e.label, ...(e.tags ?? [])].map(s => s.toLowerCase()),
          };
        });
      const groups = messages.groups
        .filter(g => g.order !== COMPONENT_GROUP && emojis.some(e => e.group === g.order))
        .map(g => ({ id: g.order, name: g.message }));
      return { emojis, groups, unsupported };
    });
    cache.set(lang, data);
  }
  return data;
}

/** Shortcode matches first, then names and keywords that start with the query, then any match. */
export function searchEmojis(emojis: Emoji[], query: string, limit = 50): Emoji[] {
  const q = query.trim().toLowerCase();
  if (!q) return emojis.slice(0, limit);
  const scored: [number, number, Emoji][] = [];
  emojis.forEach((e, i) => {
    let score = 0;
    if (e.shortcodes.includes(q)) score = 6;
    else if (e.terms[0] === q) score = 5;
    else if (e.shortcodes.some(c => c.startsWith(q))) score = 4;
    else if (e.terms.some(term => term.split(/[\s:-]+/).some(word => word.startsWith(q)))) score = 3;
    else if (e.terms.some(term => term.includes(q)) || e.shortcodes.some(c => c.includes(q))) score = 1;
    if (score) scored.push([score, i, e]);
  });
  return scored
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .slice(0, limit)
    .map(s => s[2]);
}
