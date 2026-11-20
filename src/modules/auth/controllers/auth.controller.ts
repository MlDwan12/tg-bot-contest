import {
  Controller,
  Post,
  Body,
  Res,
  HttpCode,
  HttpStatus,
  Get,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle, SkipThrottle } from '@nestjs/throttler';
import { LoginDto } from '../dto';
import { AuthService } from '../services';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../guards';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  // Переопределяем глобальный лимит на строгий для логина:
  // 5 попыток в 15 минут с одного IP (ttl в миллисекундах; было 900 = 0,9 с).
  // Это защита от брутфорса: при скорости перебора 1 пароль/3 минуты
  // 1 миллиард паролей займёт ~190 лет.
  @Throttle({ global: { ttl: 15 * 60_000, limit: 5 } })
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const admin = await this.authService.validateAdmin(
      dto.username,
      dto.password,
    );
    const { accessToken, refreshToken } =
      await this.authService.getTokens(admin);

    const isProd = this.configService.get('NODE_ENV') === 'production';

    this.authService.setAccessCookie(res, accessToken);
    this.authService.setRefreshCookie(res, refreshToken);

    return { message: 'Успешный вход' };
  }

  // Правильный метод — POST (GET-выход можно дёрнуть картинкой с чужой страницы).
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Стереть куки мало: украденный refresh-токен работал бы ещё 30 дней
    await this.authService.revokeRefreshToken(
      req.cookies?.refreshToken as string | undefined,
    );
    this.authService.clearAuthCookies(res);
    return { message: 'Вы успешно вышли из системы' };
  }

  // ponytail: GET оставлен, пока админка не перешла на POST — потом удалить.
  @Get('logout')
  @HttpCode(HttpStatus.OK)
  logoutLegacyGet(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.logout(req, res);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me() {
    return {
      success: true,
    };
  }
}
