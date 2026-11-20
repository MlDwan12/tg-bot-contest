/**
 * Расширение сохраняемого файла — по ПРОВЕРЕННОМУ типу (fileFilter уже пропустил
 * только разрешённые mimetype), а не по имени от клиента: иначе `evil.html`
 * с типом image/png лёг бы на диск как .html и раздавался бы из /uploads.
 * По расширению бот потом решает, видео это или фото (bot.service: .mp4/.mov).
 */
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

export function extForMime(mimetype: string): string {
  return EXT_BY_MIME[mimetype] ?? '';
}
