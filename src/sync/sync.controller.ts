import { Body, Controller, Post } from '@nestjs/common';
import { TimeOffRequestsService } from '../timeoff-requests/timeoff-requests.service';
import { HcmBatchDto } from './dto/hcm-batch.dto';

@Controller('sync')
export class SyncController {
  constructor(private readonly requests: TimeOffRequestsService) {}

  @Post('hcm/batch')
  applyBatch(@Body() dto: HcmBatchDto) {
    return this.requests.applyHcmBatch(dto.balances);
  }
}

