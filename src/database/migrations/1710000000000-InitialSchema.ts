import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1710000000000 implements MigrationInterface {
  name = 'InitialSchema1710000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

    await queryRunner.query(`
      CREATE TABLE "programs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" text NOT NULL,
        "currency" varchar(3) NOT NULL,
        "total_limit" bigint NOT NULL,
        "reserved_amount" bigint NOT NULL DEFAULT 0,
        "version" integer NOT NULL DEFAULT 0,
        "last_reconciled_seq" bigint,
        "last_reconciled_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_programs" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "invoices" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "program_id" uuid NOT NULL,
        "currency" varchar(3) NOT NULL,
        "face_amount" bigint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_invoices" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_invoices_program_id" ON "invoices" ("program_id")`,
    );

    await queryRunner.query(
      `CREATE TYPE "reservation_status_enum" AS ENUM ('ACTIVE', 'RELEASED')`,
    );
    await queryRunner.query(`
      CREATE TABLE "reservations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "program_id" uuid NOT NULL,
        "invoice_id" uuid NOT NULL,
        "requested_amount" bigint NOT NULL,
        "requested_currency" varchar(3) NOT NULL,
        "reserved_amount_program_ccy" bigint NOT NULL,
        "fx_rate" numeric(20,10) NOT NULL,
        "status" "reservation_status_enum" NOT NULL DEFAULT 'ACTIVE',
        "idempotency_key" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "released_at" timestamptz,
        CONSTRAINT "PK_reservations" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_reservations_idempotency_key" UNIQUE ("idempotency_key")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_reservations_program_id" ON "reservations" ("program_id")`,
    );

    await queryRunner.query(
      `CREATE TYPE "ledger_entry_type_enum" AS ENUM ('RESERVE', 'RELEASE', 'TREASURY_UPDATE', 'RECONCILIATION')`,
    );
    await queryRunner.query(`
      CREATE TABLE "capacity_ledger_entries" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "program_id" uuid NOT NULL,
        "type" "ledger_entry_type_enum" NOT NULL,
        "amount_delta" bigint NOT NULL,
        "balance_after" bigint NOT NULL,
        "source_event_id" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_capacity_ledger_entries" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ledger_program_id" ON "capacity_ledger_entries" ("program_id")`,
    );
    // Partial unique index: dedup Kafka events while allowing many API entries with NULL source.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_ledger_source_event_id" ON "capacity_ledger_entries" ("source_event_id") WHERE "source_event_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "capacity_ledger_entries"`);
    await queryRunner.query(`DROP TYPE "ledger_entry_type_enum"`);
    await queryRunner.query(`DROP TABLE "reservations"`);
    await queryRunner.query(`DROP TYPE "reservation_status_enum"`);
    await queryRunner.query(`DROP TABLE "invoices"`);
    await queryRunner.query(`DROP TABLE "programs"`);
  }
}
