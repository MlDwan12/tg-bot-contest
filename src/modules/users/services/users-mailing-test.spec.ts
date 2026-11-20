import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UsersMailingService } from './users-mailing.service';

/** Тест админу: то же содержимое, что у рассылки, но без очереди, MailingJob и уведомлений. */
describe('UsersMailingService.sendTestMessage', () => {
  const make = (admin: unknown = { id: 1, telegramId: '750482759' }) => {
    const users = { findOne: jest.fn().mockResolvedValue(admin) };
    const jobs = { save: jest.fn() };
    const queue = { add: jest.fn(), addBulk: jest.fn() };
    const telegram = {
      sendMailingMessage: jest
        .fn()
        .mockResolvedValue({ messageId: 1, chatId: '750482759' }),
    };
    const publications = {
      getPublicationByContestId: jest.fn().mockResolvedValue({
        id: 7,
        chatId: '-1002949180383',
        telegramMessageId: 42,
        channel: { telegramUsername: 'GroupRandomTestPub' },
        payload: {
          text: 'Розыгрыш\n\nТекст',
          photoUrl: '/uploads/contests/a.png',
        },
      }),
    };
    const service = new UsersMailingService(
      users as never,
      {} as never,
      jobs as never,
      queue as never,
      telegram as never,
      publications as never,
      { log: jest.fn(), debug: jest.fn(), warn: jest.fn() } as never,
    );
    return { service, users, jobs, queue, telegram };
  };

  it('отправляет админу сразу — без очереди и без записи рассылки', async () => {
    const { service, users, jobs, queue, telegram } = make();
    await expect(
      service.sendTestMessage({
        adminTelegramId: 750482759,
        text: 'Привет',
        buttonText: 'Открыть',
        buttonUrl: 'https://t.me/x',
      }),
    ).resolves.toEqual({ sent: true });

    expect(users.findOne).toHaveBeenCalledWith({
      where: { telegramId: '750482759', role: 'admin' },
    });
    expect(telegram.sendMailingMessage).toHaveBeenCalledWith({
      chatId: '750482759',
      text: 'Привет',
      imagePath: undefined,
      buttonText: 'Открыть',
      buttonUrl: 'https://t.me/x',
    });
    expect(jobs.save).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(queue.addBulk).not.toHaveBeenCalled();
  });

  it('пост конкурса — то же содержимое, что у настоящей рассылки', async () => {
    const { service, telegram } = make();
    await service.sendTestMessage({ adminTelegramId: 750482759, contestId: 5 });
    expect(telegram.sendMailingMessage).toHaveBeenCalledWith({
      chatId: '750482759',
      text: 'Розыгрыш\n\nТекст',
      imagePath: '/uploads/contests/a.png',
      buttonText: 'Перейти к конкурсу',
      buttonUrl: 'https://t.me/GroupRandomTestPub/42',
    });
  });

  it('не админ или без Telegram — 404, в Telegram ничего не уходит', async () => {
    const { service, telegram } = make(null);
    await expect(
      service.sendTestMessage({ adminTelegramId: 1, text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(telegram.sendMailingMessage).not.toHaveBeenCalled();
  });

  it('ошибку Telegram возвращает текстом — ради этого и нужен тест', async () => {
    const { service, telegram } = make();
    telegram.sendMailingMessage.mockRejectedValue({
      response: {
        description: "Bad Request: can't parse entities: unclosed tag",
      },
    });
    const error = await service
      .sendTestMessage({ adminTelegramId: 750482759, text: '<b>x' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe(
      "Telegram не принял сообщение: Bad Request: can't parse entities: unclosed tag",
    );
  });
});

/** Список последних рассылок для админки: свежие сверху, лимит 1..20, текст обрезан. */
describe('UsersMailingService.findRecentJobs', () => {
  it('отдаёт счётчики и начало текста, лимит ограничен', async () => {
    const jobs = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'job-1',
          type: 'ALL',
          contestId: null,
          groupId: null,
          status: 'completed',
          totalRecipients: 10,
          sentCount: 8,
          blockedCount: 1,
          errorCount: 1,
          skippedCount: 0,
          text: 'x'.repeat(200),
          imagePath: '/uploads/mailing/a.png',
          createdAt: new Date('2026-11-20T10:00:00Z'),
          finishedAt: null,
        },
      ]),
    };
    const service = new UsersMailingService(
      {} as never,
      {} as never,
      jobs as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const [job] = await service.findRecentJobs(500);

    expect(jobs.find).toHaveBeenCalledWith({
      order: { createdAt: 'DESC' },
      take: 20,
    });
    expect(job).toMatchObject({ id: 'job-1', sentCount: 8, hasMedia: true });
    expect(job.textPreview).toHaveLength(120);
  });
});

/** Остановка рассылки: только идущую, иначе понятная ошибка */
describe('UsersMailingService.cancelJob', () => {
  const make = (affected: number) => {
    const qb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected }),
    };
    const jobs = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const service = new UsersMailingService(
      {} as never,
      {} as never,
      jobs as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as never,
    );
    return { service, qb };
  };

  it('идущую — ставит cancelled только для pending/processing', async () => {
    const { service, qb } = make(1);
    await expect(service.cancelJob('job-1')).resolves.toEqual({ cancelled: true });
    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' }),
    );
    expect(qb.andWhere).toHaveBeenCalledWith('"status" IN (:...active)', {
      active: ['pending', 'processing'],
    });
  });

  it('уже закончившуюся — ошибка с понятным текстом', async () => {
    const { service } = make(0);
    await expect(service.cancelJob('job-1')).rejects.toThrow(
      'Рассылка уже закончилась',
    );
  });
});
