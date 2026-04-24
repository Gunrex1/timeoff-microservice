import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceEntity } from './balance.entity';

@Injectable()
export class BalancesService {
  constructor(
    @InjectRepository(BalanceEntity)
    private readonly balancesRepo: Repository<BalanceEntity>,
  ) {}

  async getOrCreate(employeeId: string, locationId: string): Promise<BalanceEntity> {
    const existing = await this.balancesRepo.findOne({ where: { employeeId, locationId } });
    if (existing) return existing;
    const created = this.balancesRepo.create({
      employeeId,
      locationId,
      hcmBalanceDays: 0,
      reservedDays: 0,
    });
    return await this.balancesRepo.save(created);
  }

  async getBalanceView(employeeId: string, locationId: string): Promise<{
    employeeId: string;
    locationId: string;
    hcmBalanceDays: number;
    reservedDays: number;
    availableDays: number;
    updatedAt: Date;
  }> {
    const b = await this.balancesRepo.findOne({ where: { employeeId, locationId } });
    if (!b) throw new NotFoundException('Balance not found');
    const availableDays = Math.max(0, b.hcmBalanceDays - b.reservedDays);
    return {
      employeeId: b.employeeId,
      locationId: b.locationId,
      hcmBalanceDays: b.hcmBalanceDays,
      reservedDays: b.reservedDays,
      availableDays,
      updatedAt: b.updatedAt,
    };
  }
}

