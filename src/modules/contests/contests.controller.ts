import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Contest, ContestWinner } from './entities';
import { ContestWithRelations } from './types';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import {
  ContestLifecycleService,
  ContestsParticipateService,
  ContestsService,
  ContestWinnerService,
} from './services';
import {
  CreateContestDto,
  ReplaceContestWinnerDto,
  UpdateContestDto,
} from './dto';
import { UserId } from 'src/common/decorators';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ParticipateContestDto } from './dto/participate-contest.dto';
import { GetContestsQueryDto } from './dto/get-contests-query.dto';
import { Paginated } from 'src/common/response/paginated.type';
import { ContestShortInfoDto } from './dto/contest-short-info.dto';
import { contestImageUploadOptions } from './interceptors/contest-image.interceptor';
import { JwtAuthGuard } from '../auth/guards';
import { verifyTelegramInitData } from 'src/common/helpers/telegram-init-data.helper';

// media — картинка конкурса, resultsMedia — своя картинка поста с итогами
type ContestFiles = {
  media?: Express.Multer.File[];
  resultsMedia?: Express.Multer.File[];
};
const CONTEST_FILES_INTERCEPTOR = FileFieldsInterceptor(
  [
    { name: 'media', maxCount: 1 },
    { name: 'resultsMedia', maxCount: 1 },
  ],
  contestImageUploadOptions,
);

@Controller('contest')
export class ContestsController {
  constructor(
    private readonly contestsService: ContestsService,
    private readonly contestLifecycleService: ContestLifecycleService,
    private readonly contestsParticipateService: ContestsParticipateService,
    private readonly contestWinnerService: ContestWinnerService,
    private readonly logger: Logger,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  async getAllContests(
    @Query() query: GetContestsQueryDto,
  ): Promise<Paginated<Contest>> {
    this.logger.debug({ query }, 'getAllContests');
    return this.contestsService.getAllContests(query);
  }

  @Get('short-info')
  async getAllContestsShortInfo(
    @Query() query: GetContestsQueryDto,
  ): Promise<Paginated<ContestShortInfoDto>> {
    this.logger.debug({ query }, 'getAllContestsShortInfo');
    return this.contestsService.getAllContestsShortInfo(query);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(CONTEST_FILES_INTERCEPTOR)
  create(
    @UserId()
    userId: number,
    @Body() dto: CreateContestDto,
    @UploadedFiles() files?: ContestFiles,
  ): Promise<ContestWithRelations> {
    this.logger.log({ userId }, 'createContest');
    return this.contestsService.createContest(
      { ...dto, creatorId: userId },
      files?.media?.[0],
      files?.resultsMedia?.[0],
    );
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(CONTEST_FILES_INTERCEPTOR)
  updateContest(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateContestDto,
    @UserId() actorUserId: number,
    @UploadedFiles() files?: ContestFiles,
  ): Promise<ContestWithRelations> {
    return this.contestsService.updateContest(
      id,
      dto,
      files?.media?.[0],
      actorUserId,
      files?.resultsMedia?.[0],
    );
  }

  @Post(':contestId/participate')
  async participate(
    @Param('contestId', ParseIntPipe) contestId: number,
    @Body() dto: ParticipateContestDto,
  ) {
    return this.contestsParticipateService.participate(
      contestId,
      this.trustedParticipant(dto),
    );
  }

  /**
   * Кто участвует. С initData (подпись Telegram Mini App) — пользователь
   * берётся ТОЛЬКО из проверенных данных, поля тела игнорируются. Без неё —
   * как раньше, из тела (его можно подделать): пока фронт не шлёт initData.
   * REQUIRE_TELEGRAM_INIT_DATA=true — запросы без подписи отклоняются.
   */
  private trustedParticipant(dto: ParticipateContestDto) {
    const { initData, ...body } = dto;
    if (!initData) {
      if (this.configService.get<boolean>('REQUIRE_TELEGRAM_INIT_DATA')) {
        throw new UnauthorizedException('Нужна подпись Telegram (initData)');
      }
      return body;
    }

    // Мини-апп подписывает тот бот, через которого её открыли. На время
    // переезда это может быть и старый (посты и MINI_APP_URL на нём).
    const tokens = [
      this.configService.getOrThrow<string>('TELEGRAM_BOT_TOKEN'),
      this.configService.get<string>('LEGACY_BOT_TOKEN'),
    ].filter((token): token is string => !!token);
    const user = tokens
      .map((token) => verifyTelegramInitData(initData, token))
      .find(Boolean);
    if (!user) {
      // Причина отказа: возраст > суток = протухла (мини-апп долго висела
      // свёрнутой), иначе подпись чужого бота / испорченная строка
      const params = new URLSearchParams(initData);
      const authAgeSec =
        Math.floor(Date.now() / 1000) - Number(params.get('auth_date'));
      this.logger.warn(
        {
          authAgeSec,
          keys: [...params.keys()],
          // без hash повторно не использовать — можно логировать как есть
          raw: initData.replace(/hash=[0-9a-f]*/, 'hash=***').slice(0, 600),
        },
        'initData rejected',
      );
      // ponytail: на iOS подпись не сходится (25.11, причина ищется) — без
      // флага пускаем по телу, как до 23.11
      if (!this.configService.get<boolean>('REQUIRE_TELEGRAM_INIT_DATA')) {
        return body;
      }
      throw new UnauthorizedException('Подпись Telegram не прошла проверку');
    }
    return {
      groupId: body.groupId,
      telegramId: String(user.id),
      username: user.username,
      firstName: user.first_name,
      lastName: user.last_name,
    };
  }

  // Только админке: в ответе все участники с telegramId. Мини-апп сюда не ходит.
  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async getContestById(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ContestWithRelations> {
    this.logger.debug({ id }, 'getContestById');
    return this.contestsService.getContestById(id);
  }

  @Patch(':id/complete')
  @UseGuards(JwtAuthGuard)
  async completeContest(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ContestWithRelations> {
    return this.contestLifecycleService.completeContest(id);
  }

  @Patch(':id/publish-results')
  @UseGuards(JwtAuthGuard)
  async publishResults(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ContestWithRelations> {
    return this.contestLifecycleService.publishResults(id);
  }

  @Patch(':id/cancel')
  @UseGuards(JwtAuthGuard)
  async cancelContest(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ContestWithRelations> {
    return this.contestLifecycleService.cancelContest(id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  async remove(@Param('id', ParseIntPipe) contestId: number): Promise<void> {
    await this.contestsService.removeContest(contestId);
  }

  // Отдельный от Patch(':id') путь: updateContest блокирует редактирование
  // COMPLETED-конкурса (см. assertContestEditable), а тут — точечная замена
  // одного победителя постфактум (конкретного или случайного из оставшихся).
  @Patch(':id/winner')
  @UseGuards(JwtAuthGuard)
  async replaceWinner(
    @Param('id', ParseIntPipe) contestId: number,
    @Body() dto: ReplaceContestWinnerDto,
    @UserId() actorUserId: number,
  ): Promise<ContestWinner[]> {
    return this.contestWinnerService.replaceCompletedContestWinner(
      contestId,
      dto,
      actorUserId,
    );
  }
}
