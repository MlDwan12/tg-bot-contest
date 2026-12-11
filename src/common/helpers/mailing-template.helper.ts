import type { MessageEntity } from 'telegraf/types';

const WHEEL_URL = 'https://zabrat-bonus.space/HCs8Dk?b=RB';

// Договорённость с заказчиком: плейсхолдеры в шаблоне → фиксированные ссылки.
// «ВАША ССЫЛКА» и «ССЫЛКА НА КОЛЕСО» — одна и та же ссылка на колесо.
export const TEMPLATE_LINKS: Array<[RegExp, string]> = [
  [/ССЫЛКА\s+НА\s+КОЛЕСО/gi, WHEEL_URL],
  [/ВАША\s+ССЫЛКА/gi, WHEEL_URL],
  [/ССЫЛКА\s+НА\s+ГРУППУ/gi, 'https://t.me/+mKtX-iK4Y5s4MGFi'],
];

/**
 * Заменяет плейсхолдеры ссылками, сдвигая entities (жирный, кастомные эмодзи…).
 * Оффсеты Telegram — в UTF-16, как и индексы строк JS, поэтому считаем напрямую.
 * Оформление, целиком лежавшее на плейсхолдере, переезжает на ссылку;
 * старые ссылки на нём и частично задевающие его entities выкидываются.
 */
export function applyTemplateLinks(
  text: string,
  entities: MessageEntity[] = [],
  wheelUrl = WHEEL_URL, // свою ссылку на колесо присылает внешний бот (поле link)
): { text: string; entities: MessageEntity[] } {
  const matches: Array<{ start: number; end: number; url: string }> = [];
  for (const [re, fixed] of TEMPLATE_LINKS) {
    const url = fixed === WHEEL_URL ? wheelUrl : fixed;
    for (const m of text.matchAll(re)) {
      matches.push({ start: m.index, end: m.index + m[0].length, url });
    }
  }
  // С конца: замена не сдвигает ещё не обработанные позиции.
  matches.sort((a, b) => b.start - a.start);

  let ents = entities.map((e) => ({ ...e }));
  for (const { start, end, url } of matches) {
    const delta = url.length - (end - start);
    text = text.slice(0, start) + url + text.slice(end);

    const next: MessageEntity[] = [];
    for (const e of ents) {
      const eEnd = e.offset + e.length;
      if (eEnd <= start) next.push(e);
      else if (e.offset >= end) next.push({ ...e, offset: e.offset + delta });
      else if (e.type === 'text_link' || e.type === 'url') continue;
      else if (e.offset <= start && eEnd >= end)
        next.push({ ...e, length: e.length + delta });
      else if (e.offset >= start && eEnd <= end)
        next.push({ ...e, offset: start, length: url.length });
      // иначе — частичное пересечение: выкидываем
    }
    next.push({ type: 'text_link', offset: start, length: url.length, url });
    ents = next;
  }
  ents.sort((a, b) => a.offset - b.offset);
  return { text, entities: ents };
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s: string) => escape(s).replace(/"/g, '&quot;');

/** Открывающий и закрывающий тег entity; null — оформления в HTML нет (url, mention… Telegram распознаёт сам). */
function tags(e: MessageEntity): [string, string] | null {
  switch (e.type) {
    case 'bold':
      return ['<b>', '</b>'];
    case 'italic':
      return ['<i>', '</i>'];
    case 'underline':
      return ['<u>', '</u>'];
    case 'strikethrough':
      return ['<s>', '</s>'];
    case 'spoiler':
      return ['<tg-spoiler>', '</tg-spoiler>'];
    case 'code':
      return ['<code>', '</code>'];
    case 'pre':
      return e.language
        ? [`<pre><code class="language-${attr(e.language)}">`, '</code></pre>']
        : ['<pre>', '</pre>'];
    case 'blockquote':
      return ['<blockquote>', '</blockquote>'];
    case 'text_link':
      return [`<a href="${attr(e.url)}">`, '</a>'];
    case 'text_mention':
      return [`<a href="tg://user?id=${e.user.id}">`, '</a>'];
    case 'custom_emoji':
      return [
        `<tg-emoji emoji-id="${attr(e.custom_emoji_id)}">`,
        '</tg-emoji>',
      ];
    default:
      return null;
  }
}

/**
 * Текст + entities → HTML для рассылки (она шлёт с parse_mode HTML).
 * Telegram гарантирует, что entities не пересекаются частично — только вложены,
 * поэтому хватает стека: на каждой границе закрываем кончившиеся, открываем начавшиеся.
 */
export function entitiesToHtml(
  text: string,
  entities: MessageEntity[] = [],
): string {
  const ents = entities
    .filter((e) => e.length > 0 && tags(e))
    .sort((a, b) => a.offset - b.offset || b.length - a.length);
  const bounds = [
    ...new Set([
      0,
      text.length,
      ...ents.flatMap((e) => [e.offset, e.offset + e.length]),
    ]),
  ].sort((a, b) => a - b);

  const open: MessageEntity[] = [];
  let html = '';
  let next = 0;
  for (let i = 0; i < bounds.length; i++) {
    const at = bounds[i];
    while (open.length && open.at(-1)!.offset + open.at(-1)!.length <= at)
      html += tags(open.pop()!)![1];
    while (next < ents.length && ents[next].offset === at) {
      html += tags(ents[next])![0];
      open.push(ents[next++]);
    }
    if (i + 1 < bounds.length) html += escape(text.slice(at, bounds[i + 1]));
  }
  return html;
}

/** Кастомные эмодзи → обычные (внутри тега уже лежит запасной символ). */
export const stripCustomEmoji = (html: string) =>
  html.replace(/<tg-emoji[^>]*>|<\/tg-emoji>/g, '');
