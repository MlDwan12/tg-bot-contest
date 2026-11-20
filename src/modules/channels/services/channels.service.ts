import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CHANNEL_REPOSITORY } from 'src/common/constants';

import { ChannelType } from 'src/common/enums/channel';
import { Channel } from '../entities';
import type { IChannelRepository } from '../interfaces';
import { TelegramService } from 'src/modules/bot/bot.service';
import { Logger } from 'nestjs-pino';
import { Paginated } from 'src/common/response/paginated.type';
import { buildPaginatedResponse } from 'src/common/helpers/paginatedResponse.helper';
import { getPaginationParams } from 'src/common/helpers/paginationParams.helper';
import { FindOptionsWhere } from 'typeorm';

@Injectable()
export class ChannelsService {
  constructor(
    @Inject(CHANNEL_REPOSITORY)
    private readonly channelRepo: IChannelRepository,

    @Inject(forwardRef(() => TelegramService))
    private readonly telegramService: TelegramService,
    private readonly logger: Logger,
  ) {}

  async createChannel(data: {
    telegramId: number;
    telegramUsername?: string;
    name?: string;
    type?: ChannelType;
  }): Promise<Channel> {
    try {
      this.logger.debug({ data }, 'createChannel: start');

      if (!data.telegramId && !data.telegramUsername) {
        throw new BadRequestException(
          'telegramId or telegramUsername is required',
        );
      }

      if (data.telegramId) {
        const exists = await this.channelRepo.findByTelegramId(data.telegramId);

        if (exists) {
          throw new BadRequestException(
            'Channel with this telegramId already exists',
          );
        }
      }
      const chatId =
        data.telegramId ??
        (data.telegramUsername
          ? `@${data.telegramUsername.replace('@', '')}`
          : undefined);

      if (!chatId) {
        throw new BadRequestException('Invalid telegram chat id');
      }

      const tgCheck = await this.telegramService.checkBotAdmin(chatId);

      if (!tgCheck.exists) {
        throw new BadRequestException(
          'Bot is not a member of this channel/group',
        );
      }

      if (!tgCheck.isAdmin) {
        throw new BadRequestException(
          'Bot must be administrator in the channel/group',
        );
      }
      // Публичный канал (есть username) обходится ссылкой t.me/{username},
      // строим её на лету — сохранять нечего. Приватному нужен invite-link
      // от Telegram, генерируем его один раз здесь и сохраняем.
      const inviteLink = tgCheck.chat?.username
        ? undefined
        : ((await this.telegramService.createChannelInviteLink(
            tgCheck.chat!.id,
          )) ?? undefined);

      const channel = await this.channelRepo.create({
        telegramId: tgCheck.chat?.id,
        telegramUsername: tgCheck.chat?.username,
        name: tgCheck.chat?.title ?? data.name,
        type: data.type ?? ChannelType.OTHER,
        isActive: true,
        inviteLink,
      });

      return channel;
    } catch (error) {
      this.logger.error(
        {
          err: error,
          data,
        },
        'Create channel failed',
      );

      throw error;
    }
  }

  async getAllChannels(query: {
    type?: ChannelType;
    isActive?: boolean;
    page?: number;
    limit?: number;
  }): Promise<Paginated<Channel>> {
    this.logger.debug({
      query,
      msg: 'Get all channels request',
    });

    const { page, limit, skip, take } = getPaginationParams(
      query.page,
      query.limit,
    );

    const filters = {
      type: query.type,
      isActive: query.isActive,
    };

    const [items, total] = await this.channelRepo.findMany(filters, {
      skip,
      take,
    });

    return buildPaginatedResponse({
      items,
      total,
      page,
      limit,
    });
  }

  async getChannelsByIds(ids: number[]): Promise<Channel[]> {
    this.logger.debug({ ids }, 'Get channels by ids request');

    return this.channelRepo.findManyByIds(ids);
  }

  async getActiveChannels(): Promise<Channel[]> {
    this.logger.debug('Get active channels request');

    return this.channelRepo.findActive();
  }

  async getChannelById(id: number): Promise<Channel> {
    this.logger.debug({ id }, 'Get channel by id');

    const channel = await this.channelRepo.findById(id);

    if (!channel) {
      this.logger.warn({ id }, 'Channel not found');

      throw new NotFoundException(`Channel with id=${id} not found`);
    }

    return channel;
  }

  async getChannelsByParameters(
    params: FindOptionsWhere<Channel>,
  ): Promise<Channel[]> {
    this.logger.debug({ params }, 'Get channels by parameters request');

    const a = await this.channelRepo.findManyByParams(params);
    return a;
  }

  async updateChannel(
    id: number,
    data: {
      name?: string;
      telegramUsername?: string;
      isActive?: boolean;
      type?: ChannelType;
      inviteLink?: string;
    },
  ): Promise<Channel> {
    this.logger.debug({ id, data }, 'updateChannel: start');

    const updated = await this.channelRepo.update(id, data);

    this.logger.log(
      { id, updatedFields: Object.keys(data) },
      'updateChannel: done',
    );

    return updated;
  }

  async setChannelActive(id: number, isActive: boolean): Promise<void> {
    this.logger.log({ id, isActive }, 'setChannelActive');

    return this.channelRepo.setActive(id, isActive);
  }

  async deleteChannelById(id: number): Promise<void> {
    try {
      await this.channelRepo.delete(id);
      this.logger.log({ id }, 'deleteChannelById: done');
    } catch (error) {
      this.logger.error({ id, err: error }, 'deleteChannelById: failed');
      throw error;
    }
  }

  async deleteChannelByTelegramId(telegramId: number): Promise<void> {
    await this.channelRepo.deleteByTelegramId(telegramId);
    this.logger.log({ telegramId }, 'deleteChannelByTelegramId: done');
  }

  /** Сменить тип канала (казино / остальное) из админки */
  async updateType(id: number, type: ChannelType): Promise<Channel> {
    const channel = await this.channelRepo.findById(id);
    if (!channel) throw new NotFoundException('Канал не найден');
    return this.channelRepo.update(id, { type });
  }

  /**
   * Бота сделали админом канала/группы или сняли (my_chat_member).
   * - Снова админ в известном канале → включаем и обновляем название/username.
   * - Админ в новом канале → добавляем, но только если повысил наш админ
   *   (иначе любой мог бы подсунуть свой канал в список админки).
   * - Убрали или лишили прав → выключаем (isActive=false), не удаляем: на канал ссылаются конкурсы.
   */
  async syncBotMembership(params: {
    chat: { id: number; title?: string; username?: string };
    botIsAdmin: boolean;
    byOurAdmin: boolean;
  }): Promise<'added' | 'reactivated' | 'deactivated' | 'ignored'> {
    const { chat, botIsAdmin, byOurAdmin } = params;
    const existing = await this.channelRepo.findByTelegramId(chat.id);

    if (!botIsAdmin) {
      if (!existing || !existing.isActive) return 'ignored';
      await this.channelRepo.setActive(existing.id, false);
      this.logger.log({ chatId: chat.id }, 'syncBotMembership: бот больше не админ');
      return 'deactivated';
    }

    if (existing) {
      await this.channelRepo.update(existing.id, {
        isActive: true,
        name: chat.title ?? existing.name,
        telegramUsername: chat.username ?? existing.telegramUsername,
      });
      return 'reactivated';
    }

    if (!byOurAdmin) {
      this.logger.warn({ chatId: chat.id }, 'syncBotMembership: повысил не наш админ — не добавляем');
      return 'ignored';
    }
    await this.createChannel({ telegramId: chat.id, type: ChannelType.OTHER });
    this.logger.log({ chatId: chat.id }, 'syncBotMembership: канал добавлен автоматически');
    return 'added';
  }
}
