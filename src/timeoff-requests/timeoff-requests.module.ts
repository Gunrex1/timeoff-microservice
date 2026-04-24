import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceEntity } from '../balances/balance.entity';
import { HcmModule } from '../hcm/hcm.module';
import { TimeOffRequestEntity } from './timeoff-request.entity';
import { TimeOffRequestsController } from './timeoff-requests.controller';
import { TimeOffRequestsService } from './timeoff-requests.service';

@Module({
  imports: [TypeOrmModule.forFeature([TimeOffRequestEntity, BalanceEntity]), HcmModule],
  controllers: [TimeOffRequestsController],
  providers: [TimeOffRequestsService],
  exports: [TimeOffRequestsService],
})
export class TimeOffRequestsModule {}

