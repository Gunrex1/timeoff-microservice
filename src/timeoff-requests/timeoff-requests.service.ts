import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { BalanceEntity } from '../balances/balance.entity';
import { HcmClient } from '../hcm/hcm.client';
import { CreateTimeOffRequestDto } from './dto/create-timeoff-request.dto';
import { TimeOffRequestEntity, TimeOffRequestStatus } from './timeoff-request.entity';

@Injectable()
export class TimeOffRequestsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly hcm: HcmClient,
    @InjectRepository(TimeOffRequestEntity)
    private readonly requestsRepo: Repository<TimeOffRequestEntity>,
    @InjectRepository(BalanceEntity)
    private readonly balancesRepo: Repository<BalanceEntity>,
  ) {}

  async getById(id: string) {
    const r = await this.requestsRepo.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }

  async list(employeeId?: string, locationId?: string) {
    const where: Record<string, string> = {};
    if (employeeId) where.employeeId = employeeId;
    if (locationId) where.locationId = locationId;
    return this.requestsRepo.find({
      where: Object.keys(where).length ? where : undefined,
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  async create(dto: CreateTimeOffRequestDto, idempotencyKey?: string) {
    if (dto.startDate > dto.endDate) throw new BadRequestException('startDate must be <= endDate');

    return await this.dataSource.transaction(async (tx) => {
      const balances = tx.getRepository(BalanceEntity);
      const requests = tx.getRepository(TimeOffRequestEntity);

      if (idempotencyKey) {
        const existing = await requests.findOne({
          where: { employeeId: dto.employeeId, locationId: dto.locationId, idempotencyKey },
        });
        if (existing) return existing;
      }

      const balance =
        (await balances.findOne({ where: { employeeId: dto.employeeId, locationId: dto.locationId } })) ??
        balances.create({
          employeeId: dto.employeeId,
          locationId: dto.locationId,
          hcmBalanceDays: 0,
          reservedDays: 0,
        });

      const available = balance.hcmBalanceDays - balance.reservedDays;
      if (available < dto.days) {
        throw new UnprocessableEntityException('Insufficient available balance (local view)');
      }

      // Place a local hold first (prevents oversubscription during concurrent creates)
      balance.reservedDays += dto.days;
      await balances.save(balance);

      const req = requests.create({
        employeeId: dto.employeeId,
        locationId: dto.locationId,
        startDate: dto.startDate.slice(0, 10),
        endDate: dto.endDate.slice(0, 10),
        days: dto.days,
        idempotencyKey: idempotencyKey ?? null,
        status: TimeOffRequestStatus.PENDING,
        hcmReferenceId: null,
        statusReason: null,
      });

      const saved = await requests.save(req);

      // Defensive validation with source of truth; if HCM rejects, roll back hold + request.
      try {
        await this.hcm.validateCanRequest(
          { employeeId: dto.employeeId, locationId: dto.locationId },
          dto.days,
        );
      } catch (e) {
        balance.reservedDays = Math.max(0, balance.reservedDays - dto.days);
        await balances.save(balance);
        await requests.update(saved.id, {
          status: TimeOffRequestStatus.ERROR,
          statusReason: (e as Error).message,
        });
        throw new UnprocessableEntityException('HCM rejected request');
      }

      return await requests.findOneOrFail({ where: { id: saved.id } });
    });
  }

  async approve(id: string, idempotencyKey?: string) {
    return await this.dataSource.transaction(async (tx) => {
      const balances = tx.getRepository(BalanceEntity);
      const requests = tx.getRepository(TimeOffRequestEntity);

      const req = await requests.findOne({ where: { id } });
      if (!req) throw new NotFoundException('Request not found');
      if (idempotencyKey) {
        // store once; subsequent retries can be recognized by clients
        if (!req.idempotencyKey) {
          req.idempotencyKey = idempotencyKey;
          await requests.save(req);
        }
      }

      // Idempotency: approving an already-approved request returns the same resource.
      if (req.status === TimeOffRequestStatus.APPROVED) return req;

      if (req.status !== TimeOffRequestStatus.PENDING && req.status !== TimeOffRequestStatus.CONFLICT) {
        throw new BadRequestException(`Cannot approve from status ${req.status}`);
      }

      const balance = await balances.findOne({ where: { employeeId: req.employeeId, locationId: req.locationId } });
      if (!balance) throw new NotFoundException('Balance not found');

      try {
        const filed = await this.hcm.fileTimeOff(
          { employeeId: req.employeeId, locationId: req.locationId },
          req.days,
        );
        // Reflect local view immediately; batch sync will reconcile later.
        balance.reservedDays = Math.max(0, balance.reservedDays - req.days);
        balance.hcmBalanceDays = Math.max(0, balance.hcmBalanceDays - req.days);
        await balances.save(balance);

        req.status = TimeOffRequestStatus.APPROVED;
        req.hcmReferenceId = filed.referenceId;
        req.statusReason = null;
        return await requests.save(req);
      } catch (e) {
        // Keep hold? We release to avoid blocking further requests; mark as ERROR for manual intervention.
        balance.reservedDays = Math.max(0, balance.reservedDays - req.days);
        await balances.save(balance);

        req.status = TimeOffRequestStatus.ERROR;
        req.statusReason = (e as Error).message;
        return await requests.save(req);
      }
    });
  }

  async deny(id: string, reason?: string) {
    return await this.dataSource.transaction(async (tx) => {
      const balances = tx.getRepository(BalanceEntity);
      const requests = tx.getRepository(TimeOffRequestEntity);

      const req = await requests.findOne({ where: { id } });
      if (!req) throw new NotFoundException('Request not found');
      if (req.status !== TimeOffRequestStatus.PENDING && req.status !== TimeOffRequestStatus.CONFLICT) {
        throw new BadRequestException(`Cannot deny from status ${req.status}`);
      }

      const balance = await balances.findOne({ where: { employeeId: req.employeeId, locationId: req.locationId } });
      if (!balance) throw new NotFoundException('Balance not found');

      balance.reservedDays = Math.max(0, balance.reservedDays - req.days);
      await balances.save(balance);

      req.status = TimeOffRequestStatus.DENIED;
      req.statusReason = reason ?? null;
      return await requests.save(req);
    });
  }

  async cancel(id: string) {
    return await this.dataSource.transaction(async (tx) => {
      const balances = tx.getRepository(BalanceEntity);
      const requests = tx.getRepository(TimeOffRequestEntity);

      const req = await requests.findOne({ where: { id } });
      if (!req) throw new NotFoundException('Request not found');
      if (req.status !== TimeOffRequestStatus.PENDING && req.status !== TimeOffRequestStatus.CONFLICT) {
        throw new BadRequestException(`Cannot cancel from status ${req.status}`);
      }

      const balance = await balances.findOne({ where: { employeeId: req.employeeId, locationId: req.locationId } });
      if (!balance) throw new NotFoundException('Balance not found');

      balance.reservedDays = Math.max(0, balance.reservedDays - req.days);
      await balances.save(balance);

      req.status = TimeOffRequestStatus.CANCELLED;
      return await requests.save(req);
    });
  }

  /**
   * Batch sync from HCM: authoritative balances update.
   * If authoritative balance is below local reservations, deterministically mark newest requests as CONFLICT
   * until reservations fit again.
   */
  async applyHcmBatch(balancesFromHcm: Array<{ employeeId: string; locationId: string; balanceDays: number }>) {
    return await this.dataSource.transaction(async (tx) => {
      const balances = tx.getRepository(BalanceEntity);
      const requests = tx.getRepository(TimeOffRequestEntity);

      for (const item of balancesFromHcm) {
        const balance =
          (await balances.findOne({ where: { employeeId: item.employeeId, locationId: item.locationId } })) ??
          balances.create({
            employeeId: item.employeeId,
            locationId: item.locationId,
            hcmBalanceDays: 0,
            reservedDays: 0,
          });

        balance.hcmBalanceDays = item.balanceDays;
        await balances.save(balance);

        if (balance.reservedDays <= balance.hcmBalanceDays) continue;

        const pending = await requests.find({
          where: {
            employeeId: item.employeeId,
            locationId: item.locationId,
            status: TimeOffRequestStatus.PENDING,
          },
          take: 500,
        });

        // Recompute reservations defensively: keep the oldest requests first, but never exceed HCM balance.
        pending.sort((a, b) => {
          const ad = a.createdAt ? a.createdAt.getTime() : 0;
          const bd = b.createdAt ? b.createdAt.getTime() : 0;
          if (ad !== bd) return ad - bd; // oldest first
          return a.id.localeCompare(b.id);
        });

        let keepSum = 0;
        const toConflict: TimeOffRequestEntity[] = [];
        for (const req of pending) {
          if (keepSum + req.days <= balance.hcmBalanceDays) {
            keepSum += req.days;
          } else {
            toConflict.push(req);
          }
        }

        for (const req of toConflict) {
          req.status = TimeOffRequestStatus.CONFLICT;
          req.statusReason = 'HCM balance dropped below reserved amount after batch sync';
          await requests.save(req);
        }

        balance.reservedDays = keepSum;
        await balances.save(balance);
      }

      return { updated: balancesFromHcm.length };
    });
  }
}

