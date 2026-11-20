import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

/** Вход и отзыв сессий (перенесено из 96ada21, ветка mailing-panel). */
function makeService(admin: object | null) {
  const adminService = {
    findByLoginWithPassword: jest.fn().mockResolvedValue(admin),
  };
  return new AuthService(adminService as never, {} as never, {} as never);
}

describe('AuthService.validateAdmin', () => {
  it('нет такого логина — 401', async () => {
    await expect(makeService(null).validateAdmin('x', 'pw')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('админ без пароля — 401, а не падение bcrypt (500)', async () => {
    await expect(
      makeService({ id: 1, passwordHash: null }).validateAdmin('x', 'pw'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('неверный пароль — 401', async () => {
    const hash = await bcrypt.hash('right1', 4);
    await expect(
      makeService({ id: 1, passwordHash: hash }).validateAdmin('x', 'wrong'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('верный пароль — админ без хеша в результате', async () => {
    const hash = await bcrypt.hash('right1', 4);
    const admin = await makeService({ id: 1, passwordHash: hash }).validateAdmin(
      'x',
      'right1',
    );
    expect(admin.id).toBe(1);
    expect(admin.passwordHash).toBeUndefined();
  });
});

describe('AuthService.issueAccessTokenFromRefresh: отзыв при выходе', () => {
  const make = (tokenVersion: number) =>
    new AuthService(
      {
        findById: jest.fn().mockResolvedValue({ id: 1, role: 'admin', tokenVersion }),
      } as never,
      { signAsync: jest.fn().mockResolvedValue('jwt') } as never,
      { get: jest.fn().mockReturnValue('secret') } as never,
    );

  it('версия совпадает — новые токены', async () => {
    const result = await make(2).issueAccessTokenFromRefresh({ sub: 1, tokenVersion: 2 });
    expect(result.accessToken).toBe('jwt');
  });

  it('после выхода (версия выросла) — 401', async () => {
    await expect(
      make(3).issueAccessTokenFromRefresh({ sub: 1, tokenVersion: 2 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('токен без версии (выдан до выкатки) = версия 0 — принимается', async () => {
    await expect(make(0).issueAccessTokenFromRefresh({ sub: 1 })).resolves.toBeDefined();
  });
});
