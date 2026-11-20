import { ChannelsService } from './channels.service';

/** my_chat_member в каналах: канал появляется в админке сам, но только от нашего админа */
describe('ChannelsService.syncBotMembership', () => {
  const make = (existing: unknown = null) => {
    const repo = {
      findByTelegramId: jest.fn().mockResolvedValue(existing),
      setActive: jest.fn(),
      update: jest.fn(),
    };
    const service = new ChannelsService(
      repo as never,
      {} as never,
      { log: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() } as never,
    );
    const create = jest
      .spyOn(service, 'createChannel')
      .mockResolvedValue({} as never);
    return { service, repo, create };
  };
  const chat = { id: -100123, title: 'Канал', username: 'chan' };

  it('новый канал от нашего админа — добавляет', async () => {
    const { service, create } = make();
    await expect(
      service.syncBotMembership({ chat, botIsAdmin: true, byOurAdmin: true }),
    ).resolves.toBe('added');
    expect(create).toHaveBeenCalledWith({ telegramId: -100123, type: 'other' });
  });

  it('новый канал от чужого — не добавляет', async () => {
    const { service, create } = make();
    await expect(
      service.syncBotMembership({ chat, botIsAdmin: true, byOurAdmin: false }),
    ).resolves.toBe('ignored');
    expect(create).not.toHaveBeenCalled();
  });

  it('бота сняли в известном канале — выключает, не удаляет', async () => {
    const { service, repo } = make({ id: 5, isActive: true });
    await expect(
      service.syncBotMembership({ chat, botIsAdmin: false, byOurAdmin: false }),
    ).resolves.toBe('deactivated');
    expect(repo.setActive).toHaveBeenCalledWith(5, false);
  });

  it('снова админ в известном канале — включает и обновляет название (кто угодно)', async () => {
    const { service, repo } = make({ id: 5, isActive: false, name: 'Старое' });
    await expect(
      service.syncBotMembership({ chat, botIsAdmin: true, byOurAdmin: false }),
    ).resolves.toBe('reactivated');
    expect(repo.update).toHaveBeenCalledWith(5, {
      isActive: true,
      name: 'Канал',
      telegramUsername: 'chan',
    });
  });
});
