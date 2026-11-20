import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { UsersService } from './users.service';
import { User } from '../entities';
import { UserRole } from 'src/common/enums/user';
import { CreateUserAdmin } from 'src/modules/users/types';
import { IsNull, Not } from 'typeorm';

@Injectable()
export class AdminService {
  constructor(private readonly userService: UsersService) {}

  async createAdmin(dto: CreateUserAdmin): Promise<User> {
    const { login, password } = dto;

    const existing = await this.userService.findByLogin(login);
    if (existing) {
      throw new ConflictException('Admin with this login already exists');
    }

    try {
      const passwordHash = await bcrypt.hash(password, 10);

      const admin = await this.userService.create({
        login,
        passwordHash,
        role: UserRole.ADMIN,
      });
      // create() возвращает то, что сохранили, — хеш в ответ API не отдаём
      delete admin.passwordHash;
      return admin;
    } catch (error) {
      console.error('createAdmin error:', error);
      throw new InternalServerErrorException('Failed to create admin');
    }
  }

  async findById(id: number): Promise<User | null> {
    return this.userService.findOne({ id, role: UserRole.ADMIN });
  }

  async findByLogin(login: string): Promise<User | null> {
    return this.userService.findOne({ login, role: UserRole.ADMIN });
  }

  /** Только для входа — с passwordHash. */
  findByLoginWithPassword(login: string): Promise<User | null> {
    return this.userService.findAdminWithPasswordByLogin(login);
  }

  /** Отзыв всех refresh-токенов админа (выход): версия +1, старые токены не примутся. */
  async revokeRefreshTokens(id: number): Promise<void> {
    const admin = await this.findById(id);
    if (!admin) return;
    await this.userService.update(id, { tokenVersion: admin.tokenVersion + 1 });
  }

  /** Админы с привязанным Telegram — кому можно отправить тестовое сообщение рассылки */
  async findWithTelegram(): Promise<
    { id: number; telegramId: string; username: string | null }[]
  > {
    const admins = await this.userService.findAllByParams({
      role: UserRole.ADMIN,
      telegramId: Not(IsNull()),
    });
    return admins
      .sort((a, b) => a.id - b.id)
      .map((a) => ({
        id: a.id,
        telegramId: String(a.telegramId),
        username: a.username ?? null,
      }));
  }
}
