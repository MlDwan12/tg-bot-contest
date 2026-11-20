import { ContestParticipation } from 'src/modules/contests/entities/contest-participation.entity';
import { UserRole } from 'src/common/enums/user';
import {
  PrimaryGeneratedColumn,
  Column,
  Entity,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({
    type: 'enum',
    enum: UserRole,
    default: UserRole.USER,
  })
  role: UserRole;

  @Column({ unique: true, nullable: true })
  telegramId: string;

  @Column({ nullable: true })
  username?: string;

  @Column({ nullable: true })
  firstName?: string;

  @Column({ nullable: true })
  lastName?: string;

  @Column({ unique: true, nullable: true })
  login?: string;

  // select: false — хеш не попадает в обычные выборки и ответы API
  // (GET /users/admin/:id отдавал его). Для входа читается явно: findAdminWithPasswordByLogin.
  @Column({ nullable: true, select: false })
  passwordHash?: string;

  // Версия refresh-токенов админа: выход увеличивает её, и все ранее выданные
  // refresh-токены перестают приниматься (иначе украденный жил бы 30 дней)
  @Column({ type: 'int', default: 0 })
  tokenVersion: number;

  // Когда нажал /start в текущем боте. NULL — бот не может ему написать
  // (Telegram запрещает боту начинать диалог первым).
  @Column({ type: 'timestamp', nullable: true })
  botStartedAt?: Date | null;

  @OneToMany(() => ContestParticipation, (p) => p.user)
  participations: ContestParticipation[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
