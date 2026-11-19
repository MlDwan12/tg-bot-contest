import { OmitType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import { IsInt } from 'class-validator';
import { SendUsersMailingDto } from './send-users-mailing.dto';

/**
 * Тестовое сообщение: то же содержимое, что у рассылки (текст, кнопка, contestId),
 * но получатель — один админ по Telegram ID.
 */
export class SendTestMailingDto extends OmitType(SendUsersMailingDto, [
  'type',
  'userId',
  'groupId',
] as const) {
  @Type(() => Number)
  @IsInt()
  adminTelegramId: number;
}
