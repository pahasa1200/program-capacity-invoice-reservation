import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration';
import { AuthGuard } from './auth/auth.guard';
import { CapacityModule } from './capacity/capacity.module';
import { CurrencyModule } from './currency/currency.module';
import { KafkaModule } from './kafka/kafka.module';
import { ProgramsModule } from './programs/programs.module';
import { ReservationsModule } from './reservations/reservations.module';
import { Program } from './programs/program.entity';
import { Invoice } from './programs/invoice.entity';
import { Reservation } from './reservations/reservation.entity';
import { CapacityLedgerEntry } from './capacity/capacity-ledger-entry.entity';
import { InitialSchema1710000000000 } from './database/migrations/1710000000000-InitialSchema';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.get<string>('db.host'),
        port: config.get<number>('db.port'),
        username: config.get<string>('db.username'),
        password: config.get<string>('db.password'),
        database: config.get<string>('db.name'),
        entities: [Program, Invoice, Reservation, CapacityLedgerEntry],
        migrations: [InitialSchema1710000000000],
        // Run migrations automatically on boot so `docker compose up` just works.
        migrationsRun: (process.env.RUN_MIGRATIONS ?? 'true') !== 'false',
        synchronize: false,
        logging: ['error', 'warn'],
      }),
    }),
    CurrencyModule,
    CapacityModule,
    ProgramsModule,
    ReservationsModule,
    KafkaModule,
  ],
  providers: [
    // Global static-bearer-token auth on every route.
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
