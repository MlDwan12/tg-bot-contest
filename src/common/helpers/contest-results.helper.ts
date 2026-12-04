import { escapeHtml } from './escape-html.helper';

/**
 * Итоги конкурса: цензура ников и текст поста с победителями для канала.
 */

/**
 * Ник → первый символ, звёздочки, последние два: KnuzVladimir → K*********ir.
 * Короче 3 символов → a**. Правило как в мини-аппе, и оно идемпотентно:
 * мини-апп цензурит уже зацензуренный ник ещё раз и получает то же самое.
 */
export function maskUsername(
  username: string | null | undefined,
): string | null {
  const name = username?.replace(/^@/, '');
  if (!name) return null;
  if (name.length < 3) return `${name[0]}**`;
  return `${name[0]}${'*'.repeat(name.length - 3)}${name.slice(-2)}`;
}

// Анимированные эмодзи работают, только если у владельца бота Telegram Premium.
// fallback — обычный эмодзи для клиентов без поддержки и для повтора без них.
export const RESULTS_EMOJI = {
  confetti: { id: '5436040291507247633', fallback: '🎉' },
  cup: { id: '5409008750893734809', fallback: '🏆' },
} as const;

// Лимиты Telegram по видимому тексту: сообщение 4096, подпись к фото 1024.
// Считаем по сырому HTML (он всегда длиннее видимого текста) — с запасом.
const MAX_POST_LENGTH = 4000;
const MAX_CAPTION_LENGTH = 1000;

// Текст админа (без списка): без картинки до 3000, с картинкой до 700 —
// остаток под список победителей (~15 строк гарантированно).
export const RESULTS_TEXT_MAX = 3000;
export const RESULTS_TEXT_MAX_WITH_IMAGE = 700;


// Метка в тексте итогов: сюда встаёт список победителей. Нет метки — списка нет
// (имена, например, вписаны в картинку).
export const WINNERS_PLACEHOLDER = '{победители}';

/**
 * Текст поста с итогами. headerText — текст админа (HTML, как есть), список
 * победителей — на месте метки {победители}; без текста — стандартный со
 * списком. withPhoto — текст уйдёт подписью к фото (лимит 1024).
 */
export function buildContestResultsPost(
  winners: Array<{ place: number; username: string | null }>,
  opts: {
    useCustomEmoji: boolean;
    headerText?: string | null;
    withPhoto?: boolean;
  },
): string {
  const emoji = (e: { id: string; fallback: string }) =>
    opts.useCustomEmoji
      ? `<tg-emoji emoji-id="${e.id}">${e.fallback}</tg-emoji>`
      : e.fallback;
  const max = opts.withPhoto ? MAX_CAPTION_LENGTH : MAX_POST_LENGTH;

  const template =
    opts.headerText?.trim() ||
    `${emoji(RESULTS_EMOJI.confetti)} <b>Результаты розыгрыша:</b>\n\n` +
      `${emoji(RESULTS_EMOJI.cup)} <b>Победители:</b>\n${WINNERS_PLACEHOLDER}`;

  const at = template.indexOf(WINNERS_PLACEHOLDER);
  if (at < 0) return template;
  const before = template.slice(0, at);
  // Список ставим один раз, лишние метки убираем
  const after = template
    .slice(at + WINNERS_PLACEHOLDER.length)
    .replaceAll(WINNERS_PLACEHOLDER, '');

  return (
    before +
    formatWinners(winners, max - before.length - after.length) +
    after
  );
}

/** Строки «1. @K***ir»; не влезают в budget — обрезаем с «…и ещё N». */
function formatWinners(
  winners: Array<{ place: number; username: string | null }>,
  budget: number,
): string {
  const lines: string[] = [];
  let length = 0;
  for (let i = 0; i < winners.length; i++) {
    const masked = maskUsername(winners[i].username);
    const line = `${winners[i].place}. ${masked ? `@${escapeHtml(masked)}` : '—'}`;
    // Запас 20 под хвост «…и ещё N»
    if (length + line.length + 1 + 20 > budget) {
      lines.push(`…и ещё ${winners.length - i}`);
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join('\n');
}
