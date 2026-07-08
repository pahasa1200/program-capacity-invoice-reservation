import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { Kafka } from 'kafkajs';
import configuration from '../src/config/configuration';
import { SEED } from './seed';

/**
 * Publishes sample treasury messages to the local broker so reviewers can
 * exercise the Kafka code paths without a real treasury system. It demonstrates:
 *   1. an incremental capacity/limit update,
 *   2. a fresh reconciliation snapshot,
 *   3. an out-of-order (stale) reconciliation that should be ignored,
 *   4. a duplicate eventId that should be deduplicated (no-op).
 */
async function run() {
  const cfg = configuration();
  const kafka = new Kafka({
    clientId: `${cfg.kafka.clientId}-simulator`,
    brokers: cfg.kafka.brokers,
  });
  const producer = kafka.producer();
  await producer.connect();

  const { capacityUpdated, reconciliation } = cfg.kafka.topics;

  // 1. Incremental limit change: +$1,000,000.00 to the USD program.
  const updateEventId = randomUUID();
  await producer.send({
    topic: capacityUpdated,
    messages: [
      {
        key: SEED.programUsd,
        value: JSON.stringify({
          eventId: updateEventId,
          programId: SEED.programUsd,
          limitDelta: 100_000_000,
          asOf: new Date().toISOString(),
        }),
      },
    ],
  });
  console.log(`[1] capacity.updated sent (eventId=${updateEventId})`);

  // 1b. Duplicate delivery of the same event — must be a no-op via ledger dedup.
  await producer.send({
    topic: capacityUpdated,
    messages: [
      {
        key: SEED.programUsd,
        value: JSON.stringify({
          eventId: updateEventId,
          programId: SEED.programUsd,
          limitDelta: 100_000_000,
          asOf: new Date().toISOString(),
        }),
      },
    ],
  });
  console.log('[1b] duplicate capacity.updated sent (should be deduped)');

  // 2. Fresh reconciliation snapshot at sequence 100.
  const reconEventId = randomUUID();
  await producer.send({
    topic: reconciliation,
    messages: [
      {
        key: 'recon-100',
        value: JSON.stringify({
          eventId: reconEventId,
          sequence: 100,
          asOf: new Date().toISOString(),
          programs: [
            {
              programId: SEED.programUsd,
              currency: 'USD',
              totalLimit: 1_200_000_000, // $12,000,000.00
              reservedAmount: 0,
            },
            {
              programId: SEED.programEur,
              currency: 'EUR',
              totalLimit: 600_000_000, // €6,000,000.00
              reservedAmount: 0,
            },
          ],
        }),
      },
    ],
  });
  console.log(`[2] reconciliation seq=100 sent (eventId=${reconEventId})`);

  // 3. Out-of-order / late reconciliation at a LOWER sequence — must be ignored.
  await producer.send({
    topic: reconciliation,
    messages: [
      {
        key: 'recon-50',
        value: JSON.stringify({
          eventId: randomUUID(),
          sequence: 50,
          asOf: new Date(Date.now() - 3_600_000).toISOString(),
          programs: [
            {
              programId: SEED.programUsd,
              currency: 'USD',
              totalLimit: 900_000_000, // stale; would shrink the limit if applied
              reservedAmount: 0,
            },
          ],
        }),
      },
    ],
  });
  console.log('[3] stale reconciliation seq=50 sent (should be ignored)');

  await producer.disconnect();
  console.log('\nDone. Check the service logs and GET /programs/:id/capacity.');
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
