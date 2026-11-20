/**
 * Текст для сообщения Telegram с parse_mode HTML: без экранирования `<` и `&`
 * в названии/нике Telegram отклоняет сообщение целиком (can't parse entities).
 */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
