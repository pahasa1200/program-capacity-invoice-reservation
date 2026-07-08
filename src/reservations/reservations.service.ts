import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CapacityService } from '../capacity/capacity.service';
import { LedgerEntryType } from '../capacity/capacity-ledger-entry.entity';
import {
  EXCHANGE_RATE_PROVIDER,
  ExchangeRateProvider,
} from '../currency/exchange-rate.provider';
import { convertMinorUnits, formatRate } from '../currency/currency.util';
import { Program } from '../programs/program.entity';
import { Invoice } from '../programs/invoice.entity';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { Reservation, ReservationStatus } from './reservation.entity';

export interface ReservationResponse {
  id: string;
  programId: string;
  invoiceId: string;
  requestedAmount: number;
  requestedCurrency: string;
  reservedAmountProgramCcy: number;
  fxRate: string;
  status: ReservationStatus;
  createdAt: Date;
  releasedAt: Date | null;
}

const PG_UNIQUE_VIOLATION = '23505';

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly capacity: CapacityService,
    @Inject(EXCHANGE_RATE_PROVIDER)
    private readonly rates: ExchangeRateProvider,
  ) {}

  async create(
    dto: CreateReservationDto,
    idempotencyKey: string,
  ): Promise<ReservationResponse> {
    if (!idempotencyKey || !idempotencyKey.trim()) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    const reservationRepo = this.dataSource.getRepository(Reservation);

    // Fast path: a completed retry with the same key returns the original.
    const existing = await reservationRepo.findOne({
      where: { idempotencyKey },
    });
    if (existing) {
      return this.toResponse(existing);
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const program = await manager
          .getRepository(Program)
          .findOne({ where: { id: dto.programId } });
        if (!program) {
          throw new NotFoundException(`Program ${dto.programId} not found`);
        }

        const invoice = await manager
          .getRepository(Invoice)
          .findOne({ where: { id: dto.invoiceId } });
        if (!invoice) {
          throw new NotFoundException(`Invoice ${dto.invoiceId} not found`);
        }
        if (invoice.programId !== program.id) {
          throw new BadRequestException(
            `Invoice ${invoice.id} does not belong to program ${program.id}`,
          );
        }
        if (invoice.currency.toUpperCase() !== dto.currency.toUpperCase()) {
          throw new BadRequestException(
            `Reservation currency ${dto.currency} does not match invoice currency ${invoice.currency}`,
          );
        }

        // Lock the FX rate at reservation time and store it on the reservation.
        const rate = this.rates.getRate(dto.currency, program.currency);
        const reservedProgramCcy = convertMinorUnits(dto.amount, rate);

        const reserved = await this.capacity.reserveAtomic(
          manager,
          program.id,
          reservedProgramCcy,
        );
        if (!reserved) {
          throw new ConflictException(
            `Insufficient capacity on program ${program.id} to reserve ${reservedProgramCcy} ${program.currency}`,
          );
        }

        const reservation = await manager.getRepository(Reservation).save(
          manager.getRepository(Reservation).create({
            programId: program.id,
            invoiceId: invoice.id,
            requestedAmount: dto.amount,
            requestedCurrency: dto.currency.toUpperCase(),
            reservedAmountProgramCcy: reservedProgramCcy,
            fxRate: formatRate(rate),
            status: ReservationStatus.ACTIVE,
            idempotencyKey,
          }),
        );

        const updated = await manager
          .getRepository(Program)
          .findOne({ where: { id: program.id } });

        await this.capacity.appendLedger(manager, {
          programId: program.id,
          type: LedgerEntryType.RESERVE,
          amountDelta: reservedProgramCcy,
          balanceAfter: updated?.reservedAmount ?? reservedProgramCcy,
        });

        this.logger.log(
          `Reserved ${reservedProgramCcy} ${program.currency} on program ${program.id} (reservation ${reservation.id})`,
        );
        return this.toResponse(reservation);
      });
    } catch (err: any) {
      // Concurrent request with the same idempotency key won the insert race.
      if (err?.code === PG_UNIQUE_VIOLATION || err?.driverError?.code === PG_UNIQUE_VIOLATION) {
        const winner = await reservationRepo.findOne({
          where: { idempotencyKey },
        });
        if (winner) {
          return this.toResponse(winner);
        }
      }
      throw err;
    }
  }

  async release(id: string): Promise<ReservationResponse> {
    return this.dataSource.transaction(async (manager) => {
      const reservation = await manager
        .getRepository(Reservation)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.id = :id', { id })
        .getOne();

      if (!reservation) {
        throw new NotFoundException(`Reservation ${id} not found`);
      }

      // Idempotent: releasing an already-released reservation is a no-op.
      if (reservation.status === ReservationStatus.RELEASED) {
        return this.toResponse(reservation);
      }

      // Release using the amount locked at reservation time (stored rate), not a
      // freshly fetched one, so capacity can't leak when rates move.
      await this.capacity.releaseAtomic(
        manager,
        reservation.programId,
        reservation.reservedAmountProgramCcy,
      );

      reservation.status = ReservationStatus.RELEASED;
      reservation.releasedAt = new Date();
      await manager.getRepository(Reservation).save(reservation);

      const updated = await manager
        .getRepository(Program)
        .findOne({ where: { id: reservation.programId } });

      await this.capacity.appendLedger(manager, {
        programId: reservation.programId,
        type: LedgerEntryType.RELEASE,
        amountDelta: -reservation.reservedAmountProgramCcy,
        balanceAfter: updated?.reservedAmount ?? 0,
      });

      this.logger.log(
        `Released reservation ${reservation.id} (${reservation.reservedAmountProgramCcy} program ccy)`,
      );
      return this.toResponse(reservation);
    });
  }

  async findOne(id: string): Promise<ReservationResponse> {
    const reservation = await this.dataSource
      .getRepository(Reservation)
      .findOne({ where: { id } });
    if (!reservation) {
      throw new NotFoundException(`Reservation ${id} not found`);
    }
    return this.toResponse(reservation);
  }

  private toResponse(r: Reservation): ReservationResponse {
    return {
      id: r.id,
      programId: r.programId,
      invoiceId: r.invoiceId,
      requestedAmount: r.requestedAmount,
      requestedCurrency: r.requestedCurrency,
      reservedAmountProgramCcy: r.reservedAmountProgramCcy,
      fxRate: r.fxRate,
      status: r.status,
      createdAt: r.createdAt,
      releasedAt: r.releasedAt,
    };
  }
}
