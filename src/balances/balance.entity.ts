import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'balances' })
@Index(['employeeId', 'locationId'], { unique: true })
export class BalanceEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  employeeId!: string;

  @Column({ type: 'text' })
  locationId!: string;

  /**
   * Last known balance from HCM (source of truth).
   */
  @Column({ type: 'real' })
  hcmBalanceDays!: number;

  /**
   * Locally reserved amount for pending requests to provide fast feedback.
   */
  @Column({ type: 'real', default: 0 })
  reservedDays!: number;

  @UpdateDateColumn()
  updatedAt!: Date;
}

