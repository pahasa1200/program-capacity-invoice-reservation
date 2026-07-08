import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Program } from '../programs/program.entity';
import { CapacityLedgerEntry } from './capacity-ledger-entry.entity';
import { CapacityService } from './capacity.service';

@Module({
  imports: [TypeOrmModule.forFeature([Program, CapacityLedgerEntry])],
  providers: [CapacityService],
  exports: [CapacityService],
})
export class CapacityModule {}
