import { IsArray, IsOptional, IsString, IsUrl } from 'class-validator';
import type { MessageEntity } from 'telegraf/types';

/** Пост для рассылки от внешнего бота: уходит админу на подтверждение. */
export class IncomingMailingDto {
  @IsString()
  text: string;

  // Форматирование Telegram как есть: проверяет сам Telegram при отправке превью.
  @IsOptional()
  @IsArray()
  entities?: MessageEntity[];

  // Ссылка на колесо вместо стандартной — подставляется на место «ВАША ССЫЛКА».
  @IsOptional()
  @IsUrl({ require_protocol: true })
  link?: string;

  // Может быть пустой строкой — тогда пост без картинки. Допускается data:-префикс.
  @IsOptional()
  @IsString()
  image_base64?: string;
}
