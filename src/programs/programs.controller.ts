import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CapacityService } from '../capacity/capacity.service';

@ApiTags('programs')
@Controller('api/v1/programs')
export class ProgramsController {
  constructor(private readonly capacity: CapacityService) {}

  @Get(':id/capacity')
  @ApiOperation({
    summary: 'Current capacity for a program (limit, reserved, available)',
  })
  getCapacity(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.capacity.getCapacity(id);
  }
}
