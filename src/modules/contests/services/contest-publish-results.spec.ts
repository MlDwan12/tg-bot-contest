import { ContestStatus } from 'src/common/enums/contest';
import { ContestLifecycleService } from './contest-lifecycle.service';

// Кнопка «Опубликовать итоги»: очередь упала — флаг возвращается, кнопку можно нажать снова.
describe('ContestLifecycleService.publishResults', () => {
  it('ошибка очереди — publishResults откатывается в false', async () => {
    const repo = {
      findByIdWithRelations: jest.fn().mockResolvedValue({
        id: 1,
        status: ContestStatus.COMPLETED,
        winners: [{ place: 1 }],
        publishResults: false,
      }),
      markResultsPublished: jest.fn().mockResolvedValue(true),
      update: jest.fn(),
    };
    const queue = { add: jest.fn().mockRejectedValue(new Error('redis down')) };
    const publications = {
      getPublishedPublicationIdsForContest: jest.fn().mockResolvedValue([7]),
    };
    const service = new (ContestLifecycleService as any)(
      repo,
      {},
      queue,
      {},
      {},
      publications,
      {},
      {},
      {},
    ) as ContestLifecycleService;

    await expect(service.publishResults(1)).rejects.toThrow('redis down');
    expect(repo.update).toHaveBeenCalledWith(1, { publishResults: false });
  });
});
