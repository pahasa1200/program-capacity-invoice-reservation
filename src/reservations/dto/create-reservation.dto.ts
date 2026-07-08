import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';

export class CreateReservationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  programId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  invoiceId: string;

  @ApiProperty({
    description: 'Amount to reserve, in integer minor units (cents) of `currency`.',
    example: 500000,
  })
  @IsInt()
  @IsPositive()
  amount: number;

  @ApiProperty({ description: 'ISO 4217 currency code.', example: 'EUR' })
  @IsString()
  @Length(3, 3)
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency: string;
}
