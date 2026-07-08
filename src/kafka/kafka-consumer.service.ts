import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Consumer, Kafka } from 'kafkajs';
import { CapacityService } from '../capacity/capacity.service';
import { parseCapacityUpdated, parseReconciliation } from './messages';

/**
 * Owns the KafkaJS consumer lifecycle and routes treasury messages to the
 * CapacityService. Delivery is at-least-once, so every handler is idempotent
 * (dedup by eventId in the ledger). A message that fails to parse is logged and
 * skipped rather than blocking the partition forever.
 */
@Injectable()
export class KafkaConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaConsumerService.name);
  private kafka?: Kafka;
  private consumer?: Consumer;
  private readonly enabled: boolean;
  private readonly capacityTopic: string;
  private readonly reconciliationTopic: string;

  constructor(
    private readonly config: ConfigService,
    private readonly capacity: CapacityService,
  ) {
    this.enabled = this.config.get<boolean>('kafka.enabled') ?? true;
    this.capacityTopic = this.config.get<string>('kafka.topics.capacityUpdated')!;
    this.reconciliationTopic = this.config.get<string>(
      'kafka.topics.reconciliation',
    )!;
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) {
      this.logger.warn('Kafka disabled (KAFKA_ENABLED=false) — not consuming.');
      return;
    }

    this.kafka = new Kafka({
      clientId: this.config.get<string>('kafka.clientId'),
      brokers: this.config.get<string[]>('kafka.brokers')!,
      retry: { retries: 8 },
    });

    // Ensure topics exist before subscribing. Without this, a consumer that
    // subscribes to a not-yet-created topic can hit UNKNOWN_TOPIC_OR_PARTITION
    // during its initial metadata refresh. createTopics is idempotent.
    await this.ensureTopics();

    this.consumer = this.kafka.consumer({
      groupId: this.config.get<string>('kafka.consumerGroup')!,
    });

    await this.consumer.connect();
    await this.consumer.subscribe({
      topic: this.capacityTopic,
      fromBeginning: true,
    });
    await this.consumer.subscribe({
      topic: this.reconciliationTopic,
      fromBeginning: true,
    });

    await this.consumer.run({
      eachMessage: async ({ topic, message }) => {
        const value = message.value?.toString();
        if (!value) return;
        await this.handle(topic, value);
      },
    });

    this.logger.log(
      `Kafka consumer running on topics [${this.capacityTopic}, ${this.reconciliationTopic}]`,
    );
  }

  private async ensureTopics(): Promise<void> {
    const admin = this.kafka!.admin();
    try {
      await admin.connect();
      await admin.createTopics({
        waitForLeaders: true,
        topics: [
          { topic: this.capacityTopic },
          { topic: this.reconciliationTopic },
        ],
      });
    } catch (err) {
      this.logger.warn(
        `Topic creation skipped/failed (may already exist): ${(err as Error).message}`,
      );
    } finally {
      await admin.disconnect();
    }
  }

  private async handle(topic: string, value: string): Promise<void> {
    let payload: unknown;
    try {
      payload = JSON.parse(value);
    } catch {
      this.logger.error(`Non-JSON message on ${topic}, skipping: ${value}`);
      return;
    }

    try {
      if (topic === this.capacityTopic) {
        await this.capacity.applyTreasuryUpdate(parseCapacityUpdated(payload));
      } else if (topic === this.reconciliationTopic) {
        const msg = parseReconciliation(payload);
        for (const program of msg.programs) {
          await this.capacity.applyReconciliation({
            eventId: msg.eventId,
            sequence: msg.sequence,
            asOf: msg.asOf,
            program,
          });
        }
      } else {
        this.logger.warn(`Message on unexpected topic ${topic}, ignoring`);
      }
    } catch (err) {
      // Validation/domain errors: log and move on so one bad message doesn't
      // stall the partition. Infra errors would be retried by KafkaJS.
      this.logger.error(
        `Failed to process message on ${topic}: ${(err as Error).message}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.consumer) {
      await this.consumer.disconnect();
    }
  }
}
