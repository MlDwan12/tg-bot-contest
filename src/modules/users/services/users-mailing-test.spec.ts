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
