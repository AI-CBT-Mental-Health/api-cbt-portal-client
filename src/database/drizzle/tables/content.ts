/**
 * Content — schema Drizzle (domain `content`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import { mssqlTable, nvarchar, datetime2, int, ntext, bit, bigint, primaryKey, index, uniqueIndex } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

export const articles = mssqlTable("articles", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	category: nvarchar({ length: 100 }).default(sql`N'Tổng quát'`).notNull(),
	title: nvarchar({ length: 500 }).notNull(),
	excerpt: nvarchar({ length: 2000 }),
	author: nvarchar({ length: 255 }),
	readTime: int("read_time").default(5).notNull(),
	ts: bigint({ mode: 'number' }),
	published: bit().default(true).notNull(),
	image: nvarchar({ length: 500 }),
	imagePublicId: nvarchar("image_public_id", { length: 200 }),
	body: ntext(),
	slug: nvarchar({ length: 300 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_0a6e2c450d83e0b6052c2793334"}),
	index("IDX_ce46da62a5e412ebd1c0cf332e").on(table.category),
]);

export const faq = mssqlTable("faq", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	question: nvarchar({ length: 500 }).notNull(),
	answer: nvarchar({ length: 4000 }).notNull(),
	position: int().default(0).notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_d6f5a52b1a96dd8d0591f9fbc47"}),
]);

export const howItWorks = mssqlTable("how_it_works", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	position: int().default(0).notNull(),
	title: nvarchar({ length: 500 }).notNull(),
	description: nvarchar({ length: 4000 }),
	icon: nvarchar({ length: 100 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_d9ea068920a21150d6c11198dea"}),
]);

export const homeVideos = mssqlTable("home_videos", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	title: nvarchar({ length: 255 }),
	durationLabel: nvarchar("duration_label", { length: 100 }),
	provider: nvarchar({ length: 16 }).notNull(),
	src: nvarchar({ length: 500 }).notNull(),
	poster: nvarchar({ length: 500 }).notNull(),
	posterPublicId: nvarchar("poster_public_id", { length: 200 }),
	videoPublicId: nvarchar("video_public_id", { length: 200 }),
	published: bit().default(true).notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_home_videos"}),
]);

export const partners = mssqlTable("partners", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	name: nvarchar({ length: 255 }).notNull(),
	logo: nvarchar({ length: 500 }),
	imagePublicId: nvarchar("image_public_id", { length: 200 }),
	url: nvarchar({ length: 500 }),
	type: nvarchar({ length: 50 }).default("association"),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_998645b20820e4ab99aeae03b41"}),
]);

export const testimonials = mssqlTable("testimonials", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	name: nvarchar({ length: 255 }).notNull(),
	role: nvarchar({ length: 255 }),
	content: nvarchar({ length: 4000 }),
	rating: int().default(5).notNull(),
	avatar: nvarchar({ length: 500 }),
	imagePublicId: nvarchar("image_public_id", { length: 200 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_63b03c608bd258f115a0a4a1060"}),
]);

export const platformStats = mssqlTable("platform_stats", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	key: nvarchar({ length: 64 }).notNull(),
	value: int().default(0).notNull(),
	suffix: nvarchar({ length: 20 }),
	label: nvarchar({ length: 255 }).notNull(),
	source: nvarchar({ length: 255 }),
	icon: nvarchar({ length: 100 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_b9b4e7668b280926973ebf31619"}),
	uniqueIndex("IDX_26bf562aee76b3b1ea2c19eb09").on(table.key),
]);

export const courses = mssqlTable("courses", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	title: nvarchar({ length: 500 }).notNull(),
	subtitle: nvarchar({ length: 500 }),
	image: nvarchar({ length: 500 }),
	imagePublicId: nvarchar("image_public_id", { length: 200 }),
	price: int().default(0).notNull(),
	priceLabel: nvarchar("price_label", { length: 100 }),
	originalPrice: nvarchar("original_price", { length: 100 }),
	category: nvarchar({ length: 100 }),
	level: nvarchar({ length: 100 }),
	description: nvarchar({ length: 4000 }),
	outcomes: ntext(),
	duration: nvarchar({ length: 100 }),
	sessions: int(),
	certificate: bit().default(false).notNull(),
	featured: bit().default(false).notNull(),
	counselorId: nvarchar("counselor_id", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_3f70a487cc718ad8eda4e6d58c9"}),
]);
