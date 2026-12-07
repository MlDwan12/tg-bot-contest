import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ParticipateContestDto } from './participate-contest.dto';

const errors = (body: object) =>
  validateSync(plainToInstance(ParticipateContestDto, body)).map(
    (e) => e.property,
  );

describe('ParticipateContestDto', () => {
  it('числовые id (канал с минусом) проходят', () => {
    expect(
      errors({ telegramId: '750482759', groupId: '-1004411005905' }),
    ).toEqual([]);
  });

  it('нечисловые id — 400, а не падение базы', () => {
    expect(errors({ telegramId: 'abc', groupId: 'test' })).toEqual([
      'telegramId',
      'groupId',
    ]);
    expect(errors({ telegramId: '1.5', groupId: '1' })).toEqual(['telegramId']);
  });
});
