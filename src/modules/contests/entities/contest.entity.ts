import {
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Entity,
  JoinTable,
  ManyToMany,
} from 'typeorm';
import { ContestParticipation } from './contest-participation.entity';
import { User } from 'src/modules/users/entities';
import {
  ContestStatus,
  ResultsImageMode,
  WinnerStrategy,
} from 'src/common/enums/contest';
import { ContestWinner } from '.';
import { Channel } from 'src/modules/channels/entities';
import { ContestPublication } from './contest-publications.entity';

@Entity('contests')
export class Contest {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  imagePath?: string;

  @Column({ nullable: true })
  buttonText?: string;

  // Пост с итогами: шапка над списком победителей (HTML). Пусто — стандартная.
  @Column({ type: 'text', nullable: true })
  resultsText?: string | null;

  @Column({ type: 'varchar', length: 16, default: ResultsImageMode.NONE })
  resultsImageMode: ResultsImageMode;

  // Своя картинка итогов (resultsImageMode = custom), /uploads/contests/...
  @Column({ type: 'varchar', nullable: true })
  resultsImagePath?: string | null;

  // Публиковать итоги при завершении. false — админ публикует кнопкой,
  // нажатие ставит true (повторно не опубликуешь)
  @Column({ default: false })
  publishResults: boolean;

  @Column({ type: 'enum', enum: ContestStatus })
  status: ContestStatus;

  @Column({ type: 'enum', enum: WinnerStrategy })
  winnerStrategy: WinnerStrategy;

  @Column()
  prizePlaces: number;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'creatorId' })
  creator: User;

  @Column()
  creatorId: number;

  @Column({ type: 'timestamp' })
  startDate: Date;

  @Column({ type: 'timestamp' })
  endDate: Date;

  // Надбавка к числу участников ТОЛЬКО на кнопке поста (админская накрутка).
  // В розыгрыш/статистику не входит. select: false — не утекает в API;
  // читать через contestRepo.getDisplayBonus.
  @Column({ type: 'int', default: 0, select: false })
  displayBonus: number;

  @ManyToMany(() => Channel)
  @JoinTable({
    name: 'contest_publish_channels',
  })
  publishChannels: Channel[];

  @ManyToMany(() => Channel)
  @JoinTable({
    name: 'contest_required_channels',
  })
  requiredChannels: Channel[];

  @OneToMany(() => ContestPublication, (p) => p.contest)
  publications: ContestPublication[];

  @OneToMany(() => ContestParticipation, (p) => p.contest)
  participants: ContestParticipation[];

  @OneToMany(() => ContestWinner, (w) => w.contest)
  winners: ContestWinner[];

  @CreateDateColumn()
  createdAt: Date;
}
