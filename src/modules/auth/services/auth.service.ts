import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AdminService } from 'src/modules/users/services';
// Консолидировано на bcryptjs (как в user-admin.service): один пакет на
// hash+compare, без нативной сборки. Хеши кросс-совместимы — не разлогинит.
import * as bcrypt from 'bcryptjs';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { User } from 'src/modules/users/entities';

export interface AccessTokenPayload {
  sub: number;
  role: string;
  login?: string | null;
  telegramId?: string | null;
}

export interface RefreshTokenPayload {
  sub: number;
  tokenVersion?: number;
}

// bcrypt-хеш случайной строки той же стоимости (10), что и настоящие:
// сравнение с ним занимает столько же времени и никогда не совпадает.
const DUMMY_PASSWORD_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.dMeXSL1D8wDmsfBVaVsSOmD9tGu2';

@Injectable()
export class AuthService {
  constructor(
    private readonly adminService: AdminService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async validateAdmin(login: string, pass: string) {
    const admin = await this.adminService.findByLoginWithPassword(login);

    // Сравниваем ВСЕГДА — даже если логина нет или у админа нет пароля
    // (с подставным хешем): иначе по времени ответа видно, существует ли
    // логин, а compare с null ронял вход в 500.
    const isMatch = await bcrypt.compare(
      pass,
      admin?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );

    if (!admin?.passwordHash || !isMatch) {
      throw new UnauthorizedException('Неверные учетные данные');
    }

    delete admin.passwordHash;
    return admin;
  }

  async getTokens(admin: User) {
    const payload: AccessTokenPayload = {
      sub: admin.id,
      role: admin.role,
      login: admin.login ?? null,
      telegramId: admin.telegramId ?? null,
    };

    const refreshPayload: RefreshTokenPayload = {
      sub: admin.id,
      tokenVersion: admin.tokenVersion,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: '15m', // совпадает с maxAge в setAccessCookie и cookie контроллера
      }),

      this.jwtService.signAsync(refreshPayload, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: '30d', // совпадает с maxAge в setRefreshCookie
      }),
    ]);

    return { accessToken, refreshToken };
  }

  async validateAccessToken(token: string): Promise<AccessTokenPayload | null> {
    try {
      return await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      return null;
    }
  }

  async validateRefreshToken(
    token: string,
  ): Promise<RefreshTokenPayload | null> {
    try {
      return await this.jwtService.verifyAsync<RefreshTokenPayload>(token, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      return null;
    }
  }

  async issueAccessTokenFromRefresh(
    refreshPayload: RefreshTokenPayload,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    user: AccessTokenPayload;
  }> {
    const userEntity = await this.adminService.findById(refreshPayload.sub);

    if (!userEntity) {
      throw new UnauthorizedException('Пользователь не найден');
    }

    // Токен выдан до выхода (версия устарела) — отозван. Токены, выданные до
    // появления версий, без поля — считаются версией 0, никого не разлогинит.
    if ((refreshPayload.tokenVersion ?? 0) !== userEntity.tokenVersion) {
      throw new UnauthorizedException('Сессия отозвана');
    }

    const user = this.buildAccessPayload(userEntity);

    // Ротация: выдаём новый refresh-токен при каждом использовании старого
    // (срок 30 дней продлевается). Старый при этом НЕ гаснет — JWT без хранилища;
    // отзыв делает только выход: tokenVersion +1 (revokeRefreshToken).
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(user, {
        secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: '15m',
      }),
      this.jwtService.signAsync(
        {
          sub: userEntity.id,
          tokenVersion: userEntity.tokenVersion,
        } satisfies RefreshTokenPayload,
        {
          secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
          expiresIn: '30d',
        },
      ),
    ]);

    return { accessToken, refreshToken, user };
  }

  /** Выход: отзывает все refresh-токены админа, если кука ещё валидна. */
  async revokeRefreshToken(token: string | undefined): Promise<void> {
    if (!token) return;
    const payload = await this.validateRefreshToken(token);
    if (payload) await this.adminService.revokeRefreshTokens(payload.sub);
  }

  buildAccessPayload(user: User): AccessTokenPayload {
    return {
      sub: user.id,
      role: user.role,
      login: user.login ?? null,
      telegramId: user.telegramId ?? null,
    };
  }

  setAccessCookie(res: Response, token: string) {
    res.cookie('accessToken', token, {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite:
        this.configService.get<string>('NODE_ENV') === 'production'
          ? 'none'
          : 'lax',
      path: '/',
      maxAge: 15 * 60 * 1000,
    });
  }

  setRefreshCookie(res: Response, token: string) {
    res.cookie('refreshToken', token, {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite:
        this.configService.get<string>('NODE_ENV') === 'production'
          ? 'none'
          : 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }

  clearAuthCookies(res: Response) {
    const secure = this.configService.get<string>('NODE_ENV') === 'production';
    const sameSite = secure ? 'none' : 'lax';

    res.clearCookie('accessToken', {
      path: '/',
      httpOnly: true,
      secure,
      sameSite,
    });

    res.clearCookie('refreshToken', {
      path: '/',
      httpOnly: true,
      secure,
      sameSite,
    });
  }
}
