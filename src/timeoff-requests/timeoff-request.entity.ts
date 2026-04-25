import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum TimeOffRequestStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  DENIED = 'DENIED',
  CANCELLED = 'CANCELLED',
  CONFLICT = 'CONFLICT',
  ERROR = 'ERROR',
}

@Entity({ name: 'time_off_requests' })
@Index(['employeeId', 'locationId'])
@Index(['employeeId', 'locationId', 'idempotencyKey'], { unique: true })
export class TimeOffRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  employeeId!: string;

  @Column({ type: 'text' })
  locationId!: string;

  @Column({ type: 'text' })
  startDate!: string; // ISO date (YYYY-MM-DD)

  @Column({ type: 'text' })
  endDate!: string; // ISO date (YYYY-MM-DD)

  @Column({ type: 'real' })
  days!: number;

  /**
   * Optional idempotency key provided by clients to make create/approve operations safe to retry.
   */
  @Column({ type: 'text', nullable: true })
  idempotencyKey!: string | null;

  @Column({ type: 'text' })
  status!: TimeOffRequestStatus;

  @Column({ type: 'text', nullable: true })
  hcmReferenceId!: string | null;

  @Column({ type: 'text', nullable: true })
  statusReason!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

