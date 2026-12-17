import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { Action, Ctx, InjectBot, Next, On, Update } from 'nestjs-telegraf';
import { Context, Markup, Telegraf } from 'telegraf';
import type { Message, MessageEntity } from 'telegraf/types';
import { MAILING_UPLOADS_DIR } from 'src/common/constants/storage.constants';
import { UserMailingType } from 'src/common/enums/user/user-mailing-type.enum';
import { UserRole } from 'src/common/enums/user/user-role.enum';
import { getAdminTelegramIdsFromEnv } from 'src/common/helpers/admin-ids.helper';
import {
  applyTemplateLinks,
  entitiesToHtml,
  stripCustomEmoji,
} from 'src/common/helpers/mailing-template.helper';
import { TelegramService } from 'src/modules/bot/bot.service';
import { ChannelsService } from 'src/modules/channels/services/channels.service';
import { SendUsersMailingDto } from '../dto/send-users-mailing.dto';
import {
  MailingImage,
  UsersMailingService,
} from '../services/users-mailing.service';
import { UsersService } from '../services/users.service';

const CAPTION_LIMIT = 1024;
const TEXT_LIMIT = 4096;

type Keyboard = ReturnType<typeof Markup.inlineKeyboard>;
const btn = (text: string, data: string) => Markup.button.callback(text, data);
const kb = (...rows: ReturnType<typeof btn>[][]) => Markup.inlineKeyboard(rows);
const BACK = btn('← Назад', 'mt:back');
// Bot API 9.4: style красит кнопку (primary — синяя, основное действие).
// telegraf 4.16 поля не знает, но Telegram получает кнопку как есть; старые клиенты — без цвета.
const ASK = kb([
  Object.assign(btn('Да, разослать', 'mt:send'), { style: 'primary' }),
  btn('Нет', 'mt:no'),
]);
const NO_BUTTONS = kb();
const AUDIENCE = kb(
  [btn('Всем', 'mt:all'), btn('Участникам канала', 'mt:grp')],
  [btn('Одному', 'mt:one'), btn('🧪 Тест мне', 'mt:test')],
  [btn('✖️ Не рассылать', 'mt:cancel')],
);

/** Черновик рассылки одного админа; его карточка — сообщение-превью. */
interface Draft {
  html: string; // parse_mode HTML, как у рассылки из админки
  image?: MailingImage; // картинка в uploads/mailings; у внешнего поста её может не быть
  chatId: number;
  messageId: number; // превью: все шаги — смена кнопок под ним
  promptId?: number; // вопрос «кому» для «Одному» — ждём ID или @ник
  target?: SendUsersMailingDto; // кому — ждёт «Да, разослать»
  askId?: number; // вопрос «Разослать этот пост?» с кнопками Да/Нет
}

/**
 * Шаблон рассылки из группы: админ пересылает боту текст, следом картинку —
 * бот склеивает их в фото с подписью, подставляет ссылки и шлёт превью.
 * Под превью — кнопки: выбор аудитории и запуск той же рассылки, что из админки
 * (очередь, статистика, остановка в админке). Шаги меняют кнопки превью, а не
 * шлют новые сообщения; короткие ответы — всплывающей подсказкой.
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
  // ponytail: тоже в памяти; картинки брошенных черновиков остаются в uploads/mailings
  private readonly drafts = new Map<number, Draft>();

  constructor(
    private readonly usersService: UsersService,
    private readonly mailing: UsersMailingService,
    private readonly channels: ChannelsService,
    private readonly telegram: TelegramService, // бот рассылки (legacy) — шлёт пост
    @InjectBot() private readonly bot: Telegraf, // новый бот — его превью и вопрос правим
    private readonly logger: Logger,
  ) {}

  @On('text')
  async onText(@Ctx() ctx: Context, @Next() next: () => Promise<void>) {
    const msg = ctx.message as Message.TextMessage;
    const draft = this.drafts.get(ctx.from?.id ?? 0);
    if (draft?.promptId && !msg.forward_origin && !msg.text.startsWith('/')) {
      if (!(await this.isAdmin(ctx))) return next();
      return this.guard(ctx, () => this.pickUser(ctx, draft, msg));
    }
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

    // Рассылку шлёт другой (legacy) бот: file_id нового ему не годится — сохраняем файл.
    // Не сохранилась — превью всё равно покажем, но без кнопок рассылки.
    const image = await this.saveImage(ctx, photo.file_id).catch(
      (err: unknown) => {
        this.logger.warn({ err }, 'Картинка шаблона не сохранилась');
        return null;
      },
    );
    await this.showDraft(ctx.chat!.id, text, entities, photo.file_id, image);
  }

  /**
   * Пост от внешнего бота (POST users/broadcast/incoming): каждому админу —
   * карточка-превью, дальше как с пересланным шаблоном. Сам ничего не рассылает:
   * запускает админ кнопкой. Возвращает, скольким админам карточка дошла.
   */
  async acceptExternal(post: {
    text: string;
    entities?: MessageEntity[];
    link?: string;
    image?: Buffer;
  }): Promise<number> {
    const { text, entities } = applyTemplateLinks(
      post.text,
      post.entities,
      post.link || undefined,
    );
    const limit = post.image ? CAPTION_LIMIT : TEXT_LIMIT;
    if (text.length > limit) {
      throw new BadRequestException(
        `Текст ${text.length} симв., максимум ${limit}${post.image ? ' (подпись к картинке)' : ''}`,
      );
    }
    const image = post.image ? await this.writeImage(post.image) : undefined;
    const notice =
      '📥 Пост от внешнего бота. Проверьте превью и выберите, кому разослать.' +
      (post.link && !text.includes(post.link)
        ? '\n⚠️ В тексте нет «ВАША ССЫЛКА» — присланная ссылка не подставлена.'
        : '');

    let delivered = 0;
    for (const id of getAdminTelegramIdsFromEnv()) {
      const user = await this.usersService.findByTelegramId(id);
      if (user?.role !== UserRole.ADMIN) continue;
      const chatId = Number(id);
      // Не дошло (админ не запускал нового бота) — showDraft вернёт false.
      await this.bot.telegram.sendMessage(chatId, notice).catch(() => {});
      const photo = post.image && { source: post.image };
      if (await this.showDraft(chatId, text, entities, photo, image)) {
        delivered++;
      }
    }
    return delivered;
  }

  /**
   * Превью с кнопками аудитории + черновик. image === null — картинку сохранить
   * не вышло: превью без кнопок. Черновик на чат один: новый затирает старый.
   * true — превью ушло.
   */
  private async showDraft(
    chatId: number,
    text: string,
    entities: MessageEntity[],
    photo: string | { source: Buffer } | undefined,
    image: MailingImage | null | undefined,
  ): Promise<boolean> {
    const tg = this.bot.telegram;
    const buttons = image !== null ? AUDIENCE : {};
    const send = (ents: MessageEntity[]): Promise<Message> =>
      photo
        ? tg.sendPhoto(chatId, photo, {
            caption: text,
            caption_entities: ents,
            ...buttons,
          })
        : tg.sendMessage(chatId, text, { entities: ents, ...buttons });

    // Ошибка, вылетевшая из обработчика, может остановить polling всего бота.
    let preview: Message;
    try {
      try {
        preview = await send(entities);
      } catch (err: unknown) {
        // Кастомные (анимированные) эмодзи боту могут быть недоступны —
        // пробуем без них, чтобы админ хотя бы увидел пост.
        if (!entities.some((e) => e.type === 'custom_emoji')) throw err;
        this.logger.warn({ err }, 'Превью шаблона с кастомными эмодзи не ушло');
        preview = await send(entities.filter((e) => e.type !== 'custom_emoji'));
        await tg.sendMessage(
          chatId,
          '⚠️ Анимированные эмодзи бот отправить не смог — в превью они обычные.',
        );
      }
    } catch (err: unknown) {
      this.logger.warn({ err, chatId }, 'Превью шаблона рассылки не ушло');
      await tg
        .sendMessage(
          chatId,
          'Не получилось собрать превью, подробности в логах.',
        )
        .catch(() => {});
      return false;
    }

    if (image === null) {
      await tg.sendMessage(
        chatId,
        'Картинку не удалось сохранить — разослать из бота не получится.',
      );
      return true;
    }
    this.drafts.set(chatId, {
      html: entitiesToHtml(text, entities),
      image,
      chatId,
      messageId: preview.message_id,
    });
    return true;
  }

  @Action(/^mt:(\w+)(?::(-?\d+))?$/)
  async onAction(@Ctx() ctx: Context & { match: RegExpExecArray }) {
    if (!(await this.isAdmin(ctx))) return void (await this.toast(ctx));
    const draft = this.drafts.get(ctx.from!.id);
    const tapped = ctx.callbackQuery?.message?.message_id;
    const fromCard =
      !!draft && (tapped === draft.messageId || tapped === draft.askId);
    if (!draft || !fromCard) {
      return void (await this.toast(
        ctx,
        ctx.match[1] === 'done'
          ? 'Рассылка уже запущена: прогресс — в уведомлении, остановить можно в админке.'
          : ctx.match[1] === 'off'
            ? 'Этот пост отменён и разослан не будет.'
            : 'Шаблон устарел — перешлите текст и картинку заново.',
        true,
      ));
    }
    await this.guard(ctx, async () => {
      await this.toast(ctx, await this.handle(ctx, draft, ctx.match));
    });
  }

  /** Один шаг на карточке. Возвращает текст всплывающей подсказки. */
  private async handle(
    ctx: Context,
    draft: Draft,
    [, step, arg]: RegExpExecArray,
  ): Promise<string | undefined> {
    switch (step) {
      case 'all':
        return this.confirm(draft, { type: UserMailingType.ALL });
      case 'grp': {
        const list = (await this.channels.getActiveChannels()).filter(
          (c) => c.telegramId,
        );
        if (!list.length) return 'Активных каналов нет.';
        await this.setKeyboard(
          draft,
          kb(
            ...list.map((c) => [
              btn(
                c.name || c.telegramUsername || String(c.telegramId),
                `mt:g:${c.telegramId}`,
              ),
            ]),
            [BACK],
          ),
        );
        return;
      }
      case 'g':
        return this.confirm(draft, {
          type: UserMailingType.GROUP,
          groupId: arg,
        });
      case 'one': {
        const prompt = await ctx.reply(
          'Кому? Пришлите Telegram ID или @ник.',
          Markup.forceReply().placeholder('@ник или ID'),
        );
        draft.promptId = prompt.message_id;
        await this.setKeyboard(draft, kb([BACK]));
        return;
      }
      case 'test':
        return (await this.sendToSelf(draft))
          ? '🧪 Отправлено вам. Анимированные эмодзи бот рассылки не умеет — в рассылке они будут обычными.'
          : '🧪 Отправлено вам ботом рассылки.';
      case 'send':
        return this.launch(draft);
      case 'back':
        await this.reset(draft);
        return;
      case 'no':
        await this.reset(draft);
        return 'Не отправлено.';
      case 'cancel':
        // Черновик удаляем — повторное нажатие уже ничего не запустит.
        this.drafts.delete(draft.chatId);
        await this.dropPrompt(draft);
        await this.setKeyboard(draft, kb([btn('✖️ Отменено', 'mt:off')]));
        return 'Отменено, рассылки не будет.';
    }
  }

  private async pickUser(ctx: Context, draft: Draft, msg: Message.TextMessage) {
    await ctx.deleteMessage(msg.message_id).catch(() => {}); // ответ админа не копим в чате
    const users = await this.mailing.findMailingUsers(msg.text);
    if (users.length !== 1) {
      await ctx.telegram
        .editMessageText(
          draft.chatId,
          draft.promptId,
          undefined,
          users.length
            ? `Нашлось ${users.length} с ником «${msg.text}» — пришлите Telegram ID.`
            : `«${msg.text}» не нашёл (админам рассылка не уходит). Пришлите ID или @ник ещё раз.`,
        )
        .catch(() => {}); // тот же текст повторно — «message is not modified»
      return;
    }
    const [user] = users;
    await this.dropPrompt(draft);
    draft.target = {
      type: UserMailingType.USER,
      userId: Number(user.telegramId),
    };
    const who = user.username ? `@${user.username}` : `ID ${user.telegramId}`;
    await this.ask(draft, `Получатель: ${who}`);
  }

  /** Аудитория выбрана: спрашиваем отдельным сообщением, сколько получат. */
  private async confirm(draft: Draft, target: SendUsersMailingDto) {
    const count = await this.mailing.countRecipients(target);
    if (!count) return 'Получателей нет.';
    draft.target = target;
    await this.ask(draft, `Получателей: ${count.toLocaleString('ru-RU')}`);
  }

  /**
   * Вопрос «Разослать?» словами и кнопки Да/Нет. Раньше была одна кнопка
   * «✅ Разослать» под постом — галочка читалась как «уже разослано».
   * Под постом кнопки убираем, чтобы нажимать было только в одном месте.
   */
  private async ask(draft: Draft, who: string) {
    await this.setKeyboard(draft, NO_BUTTONS);
    const msg = await this.bot.telegram.sendMessage(
      draft.chatId,
      `<b>Разослать этот пост?</b>\n${who}.\nПока ничего не отправлено.`,
      { parse_mode: 'HTML', reply_markup: ASK.reply_markup },
    );
    draft.askId = msg.message_id;
  }

  private async launch(draft: Draft) {
    // Двойное нажатие не запустит две рассылки: черновик забирает первое.
    // Ключ черновика — id админа; в личке он равен chatId.
    if (!draft.target || !draft.askId || !this.drafts.delete(draft.chatId)) {
      return;
    }
    const askId = draft.askId;
    await this.bot.telegram
      .editMessageReplyMarkup(
        draft.chatId,
        askId,
        undefined,
        kb([btn('⏳ Запускаю…', 'mt:done')]).reply_markup,
      )
      .catch(() => {});
    try {
      const plain = await this.sendToSelf(draft); // контрольная копия + проверка эмодзи
      const { enqueuedCount } = await this.mailing.sendMailing(
        { ...draft.target, text: draft.html },
        draft.image,
      );
      const sent = enqueuedCount.toLocaleString('ru-RU');
      await this.bot.telegram
        .editMessageText(
          draft.chatId,
          askId,
          undefined,
          `<b>Рассылка запущена</b>\n${sent} получ. · прогресс в уведомлении`,
          { parse_mode: 'HTML' },
        )
        .catch(() => {});
      await this.setKeyboard(
        draft,
        kb([btn(`✅ Запущено: ${sent} получ.`, 'mt:done')]),
      );
      return plain
        ? 'Запущено. Анимированные эмодзи бот рассылки не умеет — ушли обычные.'
        : 'Запущено. Прогресс — в уведомлении.';
    } catch (err) {
      this.drafts.set(draft.chatId, draft); // можно повторить
      await this.reset(draft).catch(() => {});
      throw err;
    }
  }

  private async reset(draft: Draft) {
    draft.target = undefined;
    await this.dropPrompt(draft);
    if (draft.askId) {
      await this.bot.telegram
        .deleteMessage(draft.chatId, draft.askId)
        .catch(() => {});
      draft.askId = undefined;
    }
    await this.setKeyboard(draft, AUDIENCE);
  }

  private async dropPrompt(draft: Draft) {
    if (!draft.promptId) return;
    await this.bot.telegram
      .deleteMessage(draft.chatId, draft.promptId)
      .catch(() => {});
    draft.promptId = undefined;
  }

  private setKeyboard(draft: Draft, keyboard: Keyboard) {
    return this.bot.telegram
      .editMessageReplyMarkup(
        draft.chatId,
        draft.messageId,
        undefined,
        keyboard.reply_markup,
      )
      .catch((err: unknown) => {
        // Нажали ту же кнопку ещё раз — кнопки не поменялись, это не ошибка.
        if (!String(err).includes('message is not modified')) throw err;
      });
  }

  /**
   * Пост себе — ботом рассылки. Анимированные эмодзи ему могут быть недоступны:
   * тогда убираем их из черновика, иначе Telegram отклонил бы пост у каждого получателя.
   * true — эмодзи пришлось убрать.
   */
  private async sendToSelf(draft: Draft): Promise<boolean> {
    const send = () =>
      this.telegram.sendMailingMessage({
        chatId: String(draft.chatId),
        text: draft.html,
        imagePath: draft.image && `/uploads/mailings/${draft.image.filename}`,
      });
    try {
      await send();
      return false;
    } catch (err: unknown) {
      if (!draft.html.includes('<tg-emoji')) throw err;
      this.logger.warn({ err }, 'Бот рассылки не принял кастомные эмодзи');
      draft.html = stripCustomEmoji(draft.html);
      await send();
      return true;
    }
  }

  private async saveImage(ctx: Context, fileId: string): Promise<MailingImage> {
    const res = await fetch(await ctx.telegram.getFileLink(fileId));
    if (!res.ok) throw new Error(`Картинка не скачалась: HTTP ${res.status}`);
    return this.writeImage(Buffer.from(await res.arrayBuffer()));
  }

  // .jpg для любой картинки: бот рассылки по расширению решает лишь «фото или видео»,
  // формат Telegram определяет по содержимому.
  private async writeImage(data: Buffer): Promise<MailingImage> {
    const filename = `mailing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    await mkdir(MAILING_UPLOADS_DIR, { recursive: true });
    await writeFile(join(MAILING_UPLOADS_DIR, filename), data);
    return { filename };
  }

  /** Всплывающая подсказка на нажатие; длинную — окном. Без ответа кнопка «крутится». */
  private toast(ctx: Context, text?: string, alert = false) {
    if (!ctx.callbackQuery) return Promise.resolve();
    return ctx
      .answerCbQuery(text?.slice(0, 200), {
        show_alert: alert || (text?.length ?? 0) > 60,
      })
      .then(() => undefined)
      .catch(() => {}); // уже ответили или запрос устарел
  }

  /** Ошибка из обработчика может остановить polling всего бота — ловим и показываем админу. */
  private async guard(ctx: Context, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err: unknown) {
      this.logger.warn({ err }, 'Рассылка из бота: ошибка');
      const reason =
        (err as { response?: { description?: string } })?.response
          ?.description ?? (err as Error)?.message;
      if (ctx.callbackQuery)
        await this.toast(ctx, `Не получилось: ${reason}`, true);
      else await ctx.reply(`Не получилось: ${reason}`).catch(() => {});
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
