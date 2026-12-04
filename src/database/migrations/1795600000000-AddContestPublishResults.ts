import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * publishResults — публиковать итоги при завершении. Новые конкурсы — нет
 * (админ публикует кнопкой), уже созданные — да, как было при их создании.
 * В свой текст итогов дописываем метку {победители} в конец: раньше список
 * дописывался всегда, теперь только на месте метки.
 */
export class AddContestPublishResults1795600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "contests" ADD "publishResults" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(
      `ALTER TABLE "contests" ALTER COLUMN "publishResults" SET DEFAULT false`,
    );
    await queryRunner.query(`
      UPDATE "contests" SET "resultsText" = "resultsText" || E'\\n\\n{победители}'
      WHERE btrim("resultsText") <> '' AND position('{победители}' in "resultsText") = 0
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "contests" SET "resultsText" = replace("resultsText", E'\\n\\n{победители}', '')
      WHERE "resultsText" LIKE E'%\\n\\n{победители}'
    `);
    await queryRunner.query(
      `ALTER TABLE "contests" DROP COLUMN "publishResults"`,
    );
  }
}
