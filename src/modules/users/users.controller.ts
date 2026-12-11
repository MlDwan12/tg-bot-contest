import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminService, TelegramUserService, UsersService } from './services';
import { CreateUserAdminDto } from './dto';
import { User } from './entities';
import { UserListItemDto } from './dto/user-list-item.dto';
import { UserDetailsDto } from './dto/get-user-details.dto';
import { Paginated } from 'src/common/response/paginated.type';
import { GetUsersQueryDto } from './dto/get-users-query.dto';
import { SendUsersMailingDto } from './dto/send-users-mailing.dto';
import { SendTestMailingDto } from './dto/send-test-mailing.dto';
import { UsersMailingService } from './services/users-mailing.service';
import { MailingCleanupService } from './services/mailing-cleanup.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { MAILING_UPLOADS_DIR } from 'src/common/constants/storage.constants';
import { JwtAuthGuard } from '../auth/guards';
import * as fs from 'fs';
import { extForMime } from 'src/common/helpers/upload-ext.helper';
import { Logger } from 'nestjs-pino';
import { AfterMoscowTimeGuard } from './guard/time.guard';
import { createHash, timingSafeEqual } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { IncomingMailingDto } from './dto/incoming-mailing.dto';
import { MailingTemplateUpdate } from './bot/mailing-template.update';

// Файл рассылки: одинаковые правила для настоящей рассылки и теста админу
const MAILING_MEDIA_INTERCEPTOR = FileInterceptor('media', {
  storage: diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(MAILING_UPLOADS_DIR, { recursive: true });
      cb(null, MAILING_UPLOADS_DIR);
    },
    filename: (req, file, cb) => {
      cb(null, `mailing-${Date.now()}${extForMime(file.mimetype)}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/quicktime', // .mov
      'video/webm',
    ].includes(file.mimetype);

    if (!ok) {
      return cb(
        new BadRequestException('Подходят только JPG, PNG, WebP, MP4, MOV, WebM'),
        false,
      );
    }

    cb(null, true);
  },
});

@Controller('users')
export class UsersController {
  constructor(
    private readonly usersAdminService: AdminService,
    private readonly userTgService: TelegramUserService,
    private readonly usersService: UsersService,
    private readonly usersMailingService: UsersMailingService,
    private readonly mailingCleanupService: MailingCleanupService,
    private readonly mailingTemplate: MailingTemplateUpdate,
    private readonly config: ConfigService,
    private readonly logger: Logger,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  async create(@Body() dto: CreateUserAdminDto): Promise<User> {
    const user = await this.usersAdminService.createAdmin(dto);
    return user;
  }

  // Списки и карточки юзеров — только админке (была выгрузка всей базы без логина).
  @Get()
  @UseGuards(JwtAuthGuard)
  async getAllUsers(
    @Query() query: GetUsersQueryDto,
  ): Promise<Paginated<UserListItemDto>> {
    return this.usersService.findAllUsersWithParticipationCount(query);
  }

  // Админы с Telegram — для «Отправить тест админу» в рассылке.
  // Объявлен ДО @Get(':id'), иначе 'admins' попадёт в ParseIntPipe и вернёт 400.
  @Get('admins')
  @UseGuards(JwtAuthGuard)
  getAdminsWithTelegram(): Promise<
    { id: number; telegramId: string; username: string | null }[]
  > {
    return this.usersAdminService.findWithTelegram();
  }

  // Последние рассылки (статус и доставка) — блок «Последние рассылки» в админке.
  @Get('broadcast/jobs')
  @UseGuards(JwtAuthGuard)
  getRecentBroadcasts(@Query('limit') limit?: string) {
    return this.usersMailingService.findRecentJobs(Number(limit) || 5);
  }

  // Остановить идущую рассылку: оставшиеся сообщения не уйдут, отправленные остаются.
  @Post('broadcast/jobs/:id/cancel')
  @UseGuards(JwtAuthGuard)
  cancelBroadcast(@Param('id') id: string): Promise<{ cancelled: true }> {
    return this.usersMailingService.cancelJob(id);
  }

  @Get('admin/:id')
  @UseGuards(JwtAuthGuard)
  async getAdminById(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<User | null> {
    return this.usersAdminService.findById(id);
  }

  @Get('user/:id')
  @UseGuards(JwtAuthGuard)
  async getUserById(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<User | null> {
    return this.userTgService.findById(id);
  }

  // Карточка юзера в админке зовёт GET /users/:id — отдаём то же, что /details.
  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async getUserCard(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<UserDetailsDto> {
    return this.usersService.findUserDetailsById(id);
  }

  @Get(':id/details')
  @UseGuards(JwtAuthGuard)
  async getUserDetails(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<UserDetailsDto> {
    return this.usersService.findUserDetailsById(id);
  }

  // Ручной запуск крона удаления рассылок (вместе с отчётом во внешний API) —
  // повторить отчёт сразу, не дожидаясь 14:00. Работает в фоне.
  @Post('mailing/cleanup/run')
  @UseGuards(JwtAuthGuard)
  runMailingCleanup(): { started: boolean } {
    return { started: this.mailingCleanupService.runNow() };
  }

  // Тест одному админу: сразу, без очереди, статистики, уведомлений и автоудаления.
  @Post('broadcast/test')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(MAILING_MEDIA_INTERCEPTOR)
  sendBroadcastTest(
    @Body() dto: SendTestMailingDto,
    @UploadedFile() image?: Express.Multer.File,
  ): Promise<{ sent: true }> {
    return this.usersMailingService.sendTestMessage(dto, image);
  }

  /**
   * Пост от внешнего бота (ключ в X-Api-Key). Не рассылает: шлёт админам
   * карточку-превью в бот, запуск — кнопкой. 200 = карточка дошла хоть одному.
   */
  @Post('broadcast/incoming')
  @HttpCode(200)
  async receiveIncomingMailing(
    @Headers('x-api-key') apiKey: string | undefined,
    @Body() dto: IncomingMailingDto,
  ): Promise<{ accepted: true; admins: number }> {
    const expected = this.config.get<string>('INCOMING_MAILING_API_KEY');
    // Хэши — одинаковой длины для timingSafeEqual, и время сравнения не выдаёт ключ.
    const sha = (s: string) => createHash('sha256').update(s).digest();
    if (!expected || !apiKey || !timingSafeEqual(sha(apiKey), sha(expected))) {
      throw new UnauthorizedException('Invalid X-Api-Key');
    }

    const b64 = dto.image_base64?.replace(/^data:[^,]*,/, '');
    const image = b64 ? Buffer.from(b64, 'base64') : undefined;
    if (b64 && !image?.length) {
      throw new BadRequestException('image_base64: не base64');
    }
    this.logger.log(
      {
        textLength: dto.text.length,
        link: dto.link,
        imageBytes: image?.length,
      },
      'Входящий пост для рассылки',
    );

    const admins = await this.mailingTemplate.acceptExternal({
      text: dto.text,
      entities: dto.entities,
      link: dto.link,
      image,
    });
    if (!admins) {
      throw new ServiceUnavailableException(
        'Пост не дошёл ни до одного админа — подробности в логах RandomBot',
      );
    }
    return { accepted: true, admins };
  }

  @Post('broadcast')
  @UseGuards(JwtAuthGuard)
  // @UseGuards(JwtAuthGuard, AfterMoscowTimeGuard)
  @UseInterceptors(MAILING_MEDIA_INTERCEPTOR)
  async sendBroadcast(
    @Body() dto: SendUsersMailingDto,
    @UploadedFile() image?: Express.Multer.File,
  ): Promise<{ jobId: string; enqueuedCount: number }> {
    this.logger.debug(`Началась рассылка ${dto.type}`, {
      dto,
      hasImage: !!image,
    });
    return await this.usersMailingService.sendMailing(dto, image);
  }
}
