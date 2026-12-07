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
): { text: string; entities: MessageEntity[] } {
  const matches: Array<{ start: number; end: number; url: string }> = [];
  for (const [re, url] of TEMPLATE_LINKS) {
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
