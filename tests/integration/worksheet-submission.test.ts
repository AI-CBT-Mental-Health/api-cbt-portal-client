/**
 * Bài nộp worksheet có cấu trúc — integration test.
 *
 * ## Kịch bản
 *
 * Tham vấn viên giao một worksheet từ catalog (kèm ảnh chụp schema). Bệnh nhân
 * điền các ô, nộp **không cần tệp**. Tham vấn viên xem lại bài nộp.
 *
 * ## Ràng buộc quan trọng
 *
 * `submissionPolicy.ts` (agent AI khác sở hữu) bắt buộc `attachments.length > 0`
 * nên **không** dùng schema đó cho dạng worksheet. Module `worksheetAssignment.ts`
 * là schema riêng — bài nộp worksheet đi qua route `POST /exercises/:id/work`
 * với nhánh validate riêng.
 */
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';

import { closeDatabase, ensureDatabase } from './harness.js';
import { getDb, type Db } from '../../src/database/db.js';
import {
  exercises,
  exerciseVersions,
  notificationLogs,
  notificationPreferences,
  users,
} from '../../src/database/drizzle/schema.js';
import { createExercisesRouter } from '../../src/modules/exercises/presentation/exercises.routes.js';
import { signAccessToken } from '../../src/modules/auth/domain/token.js';
import { errorHandler } from '../../src/core/errors/errorHandler.js';
import { buildWorksheetSnapshot } from '../../src/modules/exercises/domain/worksheetAssignment.js';

const clientId = randomUUID();
const therapistId = randomUUID();
const exerciseId = randomUUID();
let db: Db;
let app: express.Express;

const auth = (id: string, role: string) =>
  `Bearer ${signAccessToken({ sub: id, email: `${id}@test.local`, fullName: 'Test', role } as Parameters<typeof signAccessToken>[0])}`;

const snapshot = buildWorksheetSnapshot({
  id: 'thought-record-7col',
  title: 'Thought Record 7-cột',
  category: 'cognitive',
  duration: '20-30 phút',
  source: 'Provider Guide p.145, 147',
  description: 'Bảng 7 cột đầy đủ.',
  fields: [
    { id: 'situation', label: '(1) Tình huống', type: 'textarea', required: true },
    { id: 'automaticThought', label: '(2) Suy nghĩ tự động', type: 'textarea', required: true },
    { id: 'emotion', label: '(3) Cảm xúc & Tâm trạng', type: 'textarea', required: true },
    {
      id: 'rateMoodNow',
      label: '(7) Đánh giá lại tâm trạng (0-100)',
      type: 'number',
      min: 0,
      max: 100,
      required: true,
    },
  ],
  version: 1,
});

describe('structured worksheet assignment and submission', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    await db.insert(users).values(
      [
        { id: clientId, role: 'client' },
        { id: therapistId, role: 'therapist' },
      ].map((row, index) => ({
        ...row,
        email: `${row.id}@test.local`,
        fullName: 'Test',
        nickname: 'Test',
        uniqueCode: `@${row.id.slice(0, 12)}`,
        passwordHash: 'test',
        role: index ? 'therapist' : 'client',
      })),
    );
    await db.insert(exercises).values({
      id: exerciseId,
      clientId,
      counselorId: therapistId,
      title: 'Thought Record 7-cột',
      worksheetSnapshot: JSON.stringify(snapshot),
    });
    app = express();
    app.use(express.json());
    app.use('/exercises', createExercisesRouter(db));
    app.use(errorHandler);
  });

  afterAll(async () => {
    if (db) {
      await db.delete(exerciseVersions).where(eq(exerciseVersions.exerciseId, exerciseId));
      await db.delete(exercises).where(eq(exercises.id, exerciseId));
      await db
        .delete(notificationLogs)
        .where(inArray(notificationLogs.userId, [clientId, therapistId]));
      await db
        .delete(notificationPreferences)
        .where(inArray(notificationPreferences.userId, [clientId, therapistId]));
      await db.delete(users).where(inArray(users.id, [clientId, therapistId]));
    }
    await closeDatabase();
  });

  it('serves the worksheet snapshot to the client so the form matches the assignment', async () => {
    const response = await request(app)
      .get(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(clientId, 'client'));

    expect(response.status).toBe(200);
    expect(response.body.assignment.worksheetSnapshot?.handoutId).toBe('thought-record-7col');
    expect(response.body.assignment.worksheetSnapshot?.source).toBe('Provider Guide p.145, 147');
    expect(response.body.assignment.worksheetSnapshot?.fields).toHaveLength(4);
  });

  it('accepts a worksheet submission with no attachment at all', async () => {
    const response = await request(app)
      .post(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(clientId, 'client'))
      .send({
        worksheetRows: [
          { fieldId: 'situation', value: 'Họp trễ 15 phút' },
          { fieldId: 'automaticThought', value: 'Mọi người chắc nghĩ tôi vô trách nhiệm' },
          { fieldId: 'emotion', value: 'Lo lắng 80/100' },
          { fieldId: 'rateMoodNow', value: '30' },
        ],
      });

    expect(response.status).toBe(201);
    expect(response.body.submitted).toBe(true);
  });

  it('rejects a worksheet submission that leaves a required field blank', async () => {
    const response = await request(app)
      .post(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(clientId, 'client'))
      .send({
        worksheetRows: [{ fieldId: 'situation', value: 'Họp trễ 15 phút' }],
      });

    expect(response.status).toBe(422);
  });

  it('rejects a worksheet answer for a field outside the snapshot', async () => {
    const response = await request(app)
      .post(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(clientId, 'client'))
      .send({
        worksheetRows: [
          { fieldId: 'situation', value: 'x' },
          { fieldId: 'automaticThought', value: 'x' },
          { fieldId: 'emotion', value: 'x' },
          { fieldId: 'rateMoodNow', value: '30' },
          { fieldId: 'inventedField', value: 'x' },
        ],
      });

    expect(response.status).toBe(422);
  });

  it('rejects a numeric answer that is out of the declared range', async () => {
    const response = await request(app)
      .post(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(clientId, 'client'))
      .send({
        worksheetRows: [
          { fieldId: 'situation', value: 'x' },
          { fieldId: 'automaticThought', value: 'x' },
          { fieldId: 'emotion', value: 'x' },
          { fieldId: 'rateMoodNow', value: '150' },
        ],
      });

    expect(response.status).toBe(422);
  });

  it('lets the therapist read the submitted worksheet rows for review', async () => {
    const response = await request(app)
      .get(`/exercises/${exerciseId}/work`)
      .set('Authorization', auth(therapistId, 'therapist'));

    expect(response.status).toBe(200);
    expect(response.body.versions.length).toBeGreaterThan(0);
    expect(response.body.versions[0].answer.worksheetRows).toHaveLength(4);
  });

  it('creates an assignment with a worksheet snapshot so provenance is persisted', async () => {
    const created = await request(app)
      .post('/exercises')
      .set('Authorization', auth(therapistId, 'therapist'))
      .send({
        clientId,
        title: 'SOLVED — Giải quyết vấn đề 6 bước',
        worksheetSnapshot: {
          ...snapshot,
          handoutId: 'solved-problem-solving',
          title: 'SOLVED — Giải quyết vấn đề 6 bước',
        },
      });

    expect(created.status).toBe(201);
    expect(created.body.worksheetSnapshot?.handoutId).toBe('solved-problem-solving');
    expect(created.body.worksheetSnapshot?.source).toBe('Provider Guide p.145, 147');

    await db.delete(exercises).where(eq(exercises.id, created.body.id));
  });

  it('rejects an assignment whose worksheet snapshot is malformed', async () => {
    const created = await request(app)
      .post('/exercises')
      .set('Authorization', auth(therapistId, 'therapist'))
      .send({
        clientId,
        title: 'Broken worksheet',
        worksheetSnapshot: { handoutId: '', title: '', fields: [] },
      });

    expect(created.status).toBe(422);
  });
});
