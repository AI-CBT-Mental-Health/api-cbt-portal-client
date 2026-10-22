import type { MigrationInterface, QueryRunner } from "typeorm";

export class RateLimitSettings1792509358946 implements MigrationInterface {
    name = 'RateLimitSettings1792509358946'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "rate_limit_settings" ("id" nvarchar(64) NOT NULL, "created_at" datetime2 NOT NULL CONSTRAINT "DF_524aed8c3072b132f2e14238a5e" DEFAULT getdate(), "updated_at" datetime2 NOT NULL CONSTRAINT "DF_3f31b7bb383ae7e850e5b7e0d94" DEFAULT getdate(), "deleted_at" datetime2, "setting_key" nvarchar(50) NOT NULL, "is_disabled" bit NOT NULL CONSTRAINT "DF_e7bd9a0d771193f8dbdf245059f" DEFAULT 0, "disabled_reason" nvarchar(500), "disabled_by" nvarchar(64), "expires_at" datetime2(0), CONSTRAINT "PK_6f93c172b9d5b51073727b1dd91" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_fc7bc03836324c4b81a365b44e" ON "rate_limit_settings" ("setting_key") `);
        await queryRunner.query(`ALTER TABLE "articles" DROP CONSTRAINT "DF_ce46da62a5e412ebd1c0cf332eb"`);
        await queryRunner.query(`ALTER TABLE "articles" ADD CONSTRAINT "DF_ce46da62a5e412ebd1c0cf332eb" DEFAULT 'Tổng quát' FOR "category"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "articles" DROP CONSTRAINT "DF_ce46da62a5e412ebd1c0cf332eb"`);
        await queryRunner.query(`ALTER TABLE "articles" ADD CONSTRAINT "DF_ce46da62a5e412ebd1c0cf332eb" DEFAULT 'T?ng quát' FOR "category"`);
        await queryRunner.query(`DROP INDEX "IDX_fc7bc03836324c4b81a365b44e" ON "rate_limit_settings"`);
        await queryRunner.query(`DROP TABLE "rate_limit_settings"`);
    }

}
