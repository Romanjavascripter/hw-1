import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Avatar } from './avatar.entity.js';
import type { Transfer } from './transfer.entity.js';

@Entity('users')
@Index('IDX_users_email_lower_active', { synchronize: false })
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 50 })
  @Index('IDX_users_login_active', {
    unique: true,
    where: '"deletedAt" IS NULL',
  })
  login: string;

  @Column({ length: 50 })
  email: string;

  @Column({ length: 60, select: false })
  password: string;

  @Column({ type: 'int' })
  age: number;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null;

  @Column({ type: 'varchar', nullable: true, select: false })
  refreshTokenHash: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0 })
  balance: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz' })
  deletedAt?: Date | null;

  @OneToMany('Avatar', 'user')
  avatars: Avatar[];

  @OneToMany('Transfer', 'sender')
  sentTransfers: Transfer[];

  @OneToMany('Transfer', 'receiver')
  receivedTransfers: Transfer[];
}
