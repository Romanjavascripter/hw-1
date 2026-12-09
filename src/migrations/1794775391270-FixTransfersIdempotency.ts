import { MigrationInterface, QueryRunner } from 'typeorm';

export class FixTransfersIdempotency1794775391270 implements MigrationInterface {
  name = 'FixTransfersIdempotency1794775391270';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transfers" DROP CONSTRAINT IF EXISTS "UQ_49061dae56a8d231067a8446a49"`,
    );

    await queryRunner.query(
      `ALTER TABLE "transfers" ALTER COLUMN "idempotency_key" TYPE uuid USING "idempotency_key"::uuid`,
    );

    await queryRunner.query(
      `ALTER TABLE "transfers" ADD CONSTRAINT "UQ_transfers_sender_idempotency" UNIQUE ("sender_id", "idempotency_key")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transfers" DROP CONSTRAINT IF EXISTS "UQ_49061dae56a8d231067a8446a49"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transfers" ALTER COLUMN "idempotency_key" TYPE varchar USING "idempotency_key"::varchar`,
    );
    await queryRunner.query(
      `ALTER TABLE "transfers" ADD CONSTRAINT "UQ_transfers_idempotency_key" UNIQUE ("idempotency_key")`,
    );
  }
}
