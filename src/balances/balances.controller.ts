import { Controller, Get, Param } from '@nestjs/common';
import { BalancesService } from './balances.service';

@Controller('balances')
export class BalancesController {
  constructor(private readonly balances: BalancesService) {}

  @Get(':employeeId/:locationId')
  getBalance(@Param('employeeId') employeeId: string, @Param('locationId') locationId: string) {
    return this.balances.getBalanceView(employeeId, locationId);
  }
}

