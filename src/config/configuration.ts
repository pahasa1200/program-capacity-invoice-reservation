export interface AppConfig {
  port: number;
  nodeEnv: string;
  authToken: string;
  db: {
    host: string;
    port: number;
    username: string;
    password: string;
    name: string;
  };
  kafka: {
    enabled: boolean;
    brokers: string[];
    clientId: string;
    consumerGroup: string;
    topics: {
      capacityUpdated: string;
      reconciliation: string;
    };
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  authToken: process.env.API_AUTH_TOKEN ?? 'local-dev-secret-token',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    username: process.env.DB_USERNAME ?? 'postgres',
    password: process.env.DB_PASSWORD ?? 'postgres',
    name: process.env.DB_NAME ?? 'capacity',
  },
  kafka: {
    enabled: (process.env.KAFKA_ENABLED ?? 'true') !== 'false',
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean),
    clientId: process.env.KAFKA_CLIENT_ID ?? 'capacity-service',
    consumerGroup: process.env.KAFKA_CONSUMER_GROUP ?? 'capacity-service-group',
    topics: {
      capacityUpdated:
        process.env.TOPIC_CAPACITY_UPDATED ?? 'treasury.capacity.updated',
      reconciliation:
        process.env.TOPIC_CAPACITY_RECONCILIATION ??
        'treasury.capacity.reconciliation',
    },
  },
});
