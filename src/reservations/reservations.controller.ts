import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { ReservationsService } from './reservations.service';

@ApiTags('reservations')
@Controller('api/v1/reservations')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a capacity reservation for an invoice' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique key; retries with the same key return the original reservation.',
  })
  create(
    @Body() dto: CreateReservationDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return this.reservations.create(dto, idempotencyKey);
  }

  @Post(':id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Release a reservation (idempotent, no double-credit)' })
  release(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.reservations.release(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a reservation by id' })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.reservations.findOne(id);
  }
}
