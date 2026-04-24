import { Type } from 'class-transformer';
import { IsArray, IsNotEmpty, IsNumber, IsString, ValidateNested } from 'class-validator';

class HcmBatchBalanceItemDto {
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @IsString()
  @IsNotEmpty()
  locationId!: string;

  @IsNumber()
  balanceDays!: number;
}

export class HcmBatchDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HcmBatchBalanceItemDto)
  balances!: HcmBatchBalanceItemDto[];
}

