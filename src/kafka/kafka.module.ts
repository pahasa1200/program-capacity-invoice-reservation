import { Module } from '@nestjs/common';
import { CapacityModule } from '../capacity/capacity.module';
import { KafkaConsumerService } from './kafka-consumer.service';

@Module({
  imports: [CapacityModule],
  providers: [KafkaConsumerService],
})
export class KafkaModule {}
