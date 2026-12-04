import { Logger } from 'nestjs-pino';
import { Ctx, Next, On, Update } from 'nestjs-telegraf';
import { Context } from 'telegraf';
import type { Message, MessageEntity } from 'telegraf/types';
import { UserRole } from 'src/common/enums/user/user-role.enum';
import { getAdminTelegramIdsFromEnv } from 'src/common/helpers/admin-ids.helper';
import { applyTemplateLinks } from 'src/common/helpers/mailing-template.helper';
import { UsersService } from '../services/users.service';

const CAPTION_LIMIT = 1024;

/**
 * Шаблон рассылки из группы: админ пересылает боту текст, следом картинку —
 * бот склеивает их в фото с подписью, подставляет ссылки и шлёт превью.
 * Без BotAdminGuard на классе: on('text'/'photo') ловит всех, и отказ guard'а
 * оборвал бы цепочку для /start и прочих. Чужое отдаём дальше через next().
 */
@Update()
export class MailingTemplateUpdate {
  // ponytail: в памяти процесса — после рестарта текст надо переслать заново.
  private readonly pending = new Map<
    number,
    { text: string; entities?: MessageEntity[] }
  >();

  constructor(
    private readonly usersService: UsersService,
    private readonly logger: Logger,
  ) {}

  @On('text')
  async onText(@Ctx() ctx: Context, @Next() next: () => Promise<void>) {
    const msg = ctx.message as Message.TextMessage;
    if (!msg.forward_origin || !(await this.isAdmin(ctx))) return next();

    this.pending.set(ctx.from!.id, { text: msg.text, entities: msg.entities });
    await ctx.reply('Текст шаблона получил. Теперь перешлите картинку.');
  }

  @On('photo')
  async onPhoto(@Ctx() ctx: Context, @Next() next: () => Promise<void>) {
    const tpl = this.pending.get(ctx.from?.id ?? 0);
    if (!tpl || !(await this.isAdmin(ctx))) return next();
    this.pending.delete(ctx.from!.id);

    const photo = (ctx.message as Message.PhotoMessage).photo.at(-1)!;
    const { text, entities } = applyTemplateLinks(tpl.text, tpl.entities);
    if (text.length > CAPTION_LIMIT) {
      await ctx.reply(
        `Текст ${text.length} симв., а подпись к фото — максимум ${CAPTION_LIMIT}. Сократите шаблон.`,
      );
      return;
    }

    const send = (ents: MessageEntity[]) =>
      ctx.replyWithPhoto(photo.file_id, {
        caption: text,
        caption_entities: ents,
      });

    // Ошибка, вылетевшая из обработчика, может остановить polling всего бота.
    try {
      try {
        await send(entities);
      } catch (err: unknown) {
        // Кастомные (анимированные) эмодзи боту могут быть недоступны —
        // пробуем без них, чтобы админ хотя бы увидел пост.
        if (!entities.some((e) => e.type === 'custom_emoji')) throw err;
        this.logger.warn({ err }, 'Превью шаблона с кастомными эмодзи не ушло');
        await send(entities.filter((e) => e.type !== 'custom_emoji'));
        await ctx.reply(
          '⚠️ Анимированные эмодзи бот отправить не смог — в превью они обычные.',
        );
      }
    } catch (err: unknown) {
      this.logger.warn({ err }, 'Превью шаблона рассылки не ушло');
      await ctx
        .reply('Не получилось собрать превью, подробности в логах.')
        .catch(() => {});
    }
  }

  private async isAdmin(ctx: Context): Promise<boolean> {
    const id = ctx.from?.id ? String(ctx.from.id) : null;
    if (ctx.chat?.type !== 'private' || !id) return false;
    // Сначала env — обычный юзер не порождает запрос в БД.
    if (!getAdminTelegramIdsFromEnv().includes(id)) return false;
    const user = await this.usersService.findByTelegramId(id);
    return user?.role === UserRole.ADMIN;
  }
}
