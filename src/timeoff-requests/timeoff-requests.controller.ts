import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CreateTimeOffRequestDto } from './dto/create-timeoff-request.dto';
import { TimeOffRequestsService } from './timeoff-requests.service';

@Controller('requests')
export class TimeOffRequestsController {
  constructor(private readonly requests: TimeOffRequestsService) {}

  @Get()
  list(@Query('employeeId') employeeId?: string, @Query('locationId') locationId?: string) {
    return this.requests.list(employeeId, locationId);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.requests.getById(id);
  }

  @Post()
  create(@Body() dto: CreateTimeOffRequestDto) {
    return this.requests.create(dto);
  }

  @Post(':id/approve')
  approve(@Param('id') id: string) {
    return this.requests.approve(id);
  }

  @Post(':id/deny')
  deny(@Param('id') id: string, @Body() body: { reason?: string }) {
    return this.requests.deny(id, body?.reason);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.requests.cancel(id);
  }
}

