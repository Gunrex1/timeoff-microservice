import { Module } from '@nestjs/common';
import { TimeOffRequestsModule } from '../timeoff-requests/timeoff-requests.module';
import { SyncController } from './sync.controller';

@Module({
  imports: [TimeOffRequestsModule],
  controllers: [SyncController],
})
export class SyncModule {}

