import { randomUUID } from 'node:crypto';
import { Document, Packer, Paragraph } from 'docx';
import ExcelJS from 'exceljs';
import pptxgen from 'pptxgenjs';
import PDFDocument from 'pdfkit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NotificationService } from '../../src/modules/notifications/domain/notificationService.js';
import express from 'express';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb, type Db } from '../../src/database/db.js';
import {
  users,
  exercises,
  exerciseFiles,
  exerciseVersions,
  exerciseRubrics,
  notificationPreferences,
  notificationLogs,
} from '../../src/database/drizzle/schema.js';
import { createExercisesRouter } from '../../src/modules/exercises/presentation/exercises.routes.js';
import { signAccessToken } from '../../src/modules/auth/domain/token.js';
import { errorHandler } from '../../src/core/errors/errorHandler.js';

const clientId = randomUUID();
const therapistId = randomUUID();
const strangerId = randomUUID();
const exerciseId = randomUUID();
let db: Db;
let app: express.Express;
let fileId: string;
const auth = (id: string, role: string) =>
  `Bearer ${signAccessToken({ sub: id, email: `${id}@test.local`, fullName: 'Test', role } as Parameters<typeof signAccessToken>[0])}`;

describe('private versioned homework and published feedback', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    await db.insert(users).values(
      [clientId, therapistId, strangerId].map((id, index) => ({
        id,
        email: `${id}@test.local`,
        fullName: 'Test',
        nickname: 'Test',
        uniqueCode: `@${id.slice(0, 12)}`,
        passwordHash: 'test',
        role: index ? 'therapist' : 'client',
      })),
    );
    await db
      .insert(exercises)
      .values({ id: exerciseId, clientId, counselorId: therapistId, title: 'Private practice' });
    app = express();
    app.use(express.json());
    app.use('/exercises', createExercisesRouter(db));
    app.use(errorHandler);
  });
  afterAll(async () => {
    if (db) {
      await db.delete(exerciseFiles).where(eq(exerciseFiles.exerciseId, exerciseId));
      await db.delete(exerciseVersions).where(eq(exerciseVersions.exerciseId, exerciseId));
      await db.delete(exerciseRubrics).where(eq(exerciseRubrics.exerciseId, exerciseId));
      await db.delete(exercises).where(eq(exercises.id, exerciseId));
      await db
        .delete(notificationLogs)
        .where(inArray(notificationLogs.userId, [clientId, therapistId, strangerId]));
      await db
        .delete(notificationPreferences)
        .where(inArray(notificationPreferences.userId, [clientId, therapistId, strangerId]));
      await db.delete(users).where(inArray(users.id, [clientId, therapistId, strangerId]));
    }
    await closeDatabase();
  });
  it('denies anonymous and unrelated therapist access', async () => {
    expect((await request(app).get(`/exercises/${exerciseId}/work`)).status).toBe(401);
    expect(
      (
        await request(app)
          .get(`/exercises/${exerciseId}/work`)
          .set('Authorization', auth(strangerId, 'therapist'))
      ).status,
    ).toBe(403);
  });
  it('configures rubric and stores a private file', async () => {
    const rubric = await request(app)
      .put(`/exercises/${exerciseId}/work/rubric`)
      .set('Authorization', auth(therapistId, 'therapist'))
      .send([{ id: 'effort', label: 'Effort', maxScore: 20 }]);
    expect(rubric.status).toBe(200);
    const upload = await request(app)
      .post(`/exercises/${exerciseId}/files`)
      .set('Authorization', auth(clientId, 'client'))
      .attach('file', Buffer.from('Practice notes'), {
        filename: 'practice.txt',
        contentType: 'text/plain',
      });
    expect(upload.status).toBe(201);
    fileId = upload.body.id;
    expect(
      (
        await request(app)
          .get(`/exercises/${exerciseId}/files/${fileId}`)
          .set('Authorization', auth(strangerId, 'therapist'))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/exercises/${exerciseId}/files/${fileId}`)
          .set('Authorization', auth(therapistId, 'therapist'))
      ).text,
    ).toBe('Practice notes');
  });
  it('validates real Office and PDF bytes and rejects MIME spoofing', async () => {
    const docx = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph('CBT practice')] }] }),
    );
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Practice').addRow(['Emotion', 5]);
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());
    const presentation = new pptxgen();
    presentation.addSlide().addText('CBT practice', { x: 1, y: 1, w: 5, h: 1 });
    const pptx = (await presentation.write({ outputType: 'nodebuffer' })) as Buffer;
    const pdf = await new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      const document = new PDFDocument();
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.text('CBT practice');
      document.end();
    });
    for (const [extension, mime, bytes] of [
      ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docx],
      ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsx],
      ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pptx],
      ['pdf', 'application/pdf', pdf],
    ] as const) {
      const upload = await request(app)
        .post(`/exercises/${exerciseId}/files`)
        .set('Authorization', auth(clientId, 'client'))
        .attach('file', bytes, { filename: `practice.${extension}`, contentType: mime });
      expect(upload.status, extension).toBe(201);
      const download = await request(app)
        .get(`/exercises/${exerciseId}/files/${upload.body.id}`)
        .set('Authorization', auth(therapistId, 'therapist'));
      expect(download.headers['content-length']).toBe(String(bytes.length));
      expect(download.headers['cache-control']).toContain('no-store');
    }
    const spoof = await request(app)
      .post(`/exercises/${exerciseId}/files`)
      .set('Authorization', auth(clientId, 'client'))
      .attach('file', Buffer.from('not a pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(spoof.status).toBe(422);
  });
  it('accepts publication without criteria for an explicitly empty rubric', async () => {
    const id = randomUUID();
    await db
      .insert(exercises)
      .values({ id, clientId, counselorId: therapistId, title: 'No rubric' });
    try {
      expect(
        (
          await request(app)
            .put(`/exercises/${id}/work/rubric`)
            .set('Authorization', auth(therapistId, 'therapist'))
            .send([])
        ).status,
      ).toBe(200);
      const upload = await request(app)
        .post(`/exercises/${id}/files`)
        .set('Authorization', auth(clientId, 'client'))
        .attach('file', Buffer.from('Practice'), {
          filename: 'practice.txt',
          contentType: 'text/plain',
        });
      expect(upload.status).toBe(201);
      expect(
        (
          await request(app)
            .post(`/exercises/${id}/work`)
            .set('Authorization', auth(clientId, 'client'))
            .send({ text: 'Practice' })
        ).status,
      ).toBe(422);
      expect(
        (
          await request(app)
            .post(`/exercises/${id}/work`)
            .set('Authorization', auth(clientId, 'client'))
            .send({ attachments: [{ id: upload.body.id }] })
        ).status,
      ).toBe(201);
      const result = await request(app)
        .post(`/exercises/${id}/work/review`)
        .set('Authorization', auth(therapistId, 'therapist'))
        .send({ version: 1, action: 'publish', score: 82 });
      expect(result.status).toBe(200);
    } finally {
      await db.delete(exerciseFiles).where(eq(exerciseFiles.exerciseId, id));
      await db.delete(exerciseVersions).where(eq(exerciseVersions.exerciseId, id));
      await db.delete(exerciseRubrics).where(eq(exerciseRubrics.exerciseId, id));
      await db.delete(exercises).where(eq(exercises.id, id));
    }
  });
  it('submits files, hides a draft, requests revision and preserves both versions', async () => {
    const notify = vi
      .spyOn(NotificationService.prototype, 'dispatch')
      .mockResolvedValue({} as never);
    const endpoint = `/exercises/${exerciseId}/work`;
    const submit = () =>
      request(app)
        .post(endpoint)
        .set('Authorization', auth(clientId, 'client'))
        .send({ text: '', attachments: [{ id: fileId }] });
    expect((await submit()).status).toBe(201);
    const review = (action: string, version: number) =>
      request(app)
        .post(`${endpoint}/review`)
        .set('Authorization', auth(therapistId, 'therapist'))
        .send({
          version,
          action,
          score: 10,
          feedback: 'Practice feedback',
          criteria: [{ id: 'effort', score: 15 }],
          comments: [{ fileId, location: 'Paragraph 1', text: 'Well described' }],
        });
    expect((await review('draft', 1)).status).toBe(200);
    const draft = await request(app).get(endpoint).set('Authorization', auth(clientId, 'client'));
    expect(draft.body.versions[0].review).toBeNull();
    expect((await review('revision', 1)).status).toBe(200);
    // Yêu cầu nộp lại đưa bài về trạng thái chờ thân chủ — không phải "đã nộp".
    const afterRevision = await request(app)
      .get(endpoint)
      .set('Authorization', auth(clientId, 'client'));
    expect(afterRevision.body.assignment.status).toBe('revision_requested');
    expect(afterRevision.body.assignment.gradeScore).toBeNull();
    expect(afterRevision.body.assignment.gradeFeedback).toBe('Practice feedback');
    expect((await submit()).status).toBe(201);
    const afterResubmission = await request(app)
      .get(endpoint)
      .set('Authorization', auth(clientId, 'client'));
    expect(afterResubmission.body.assignment.status).toBe('submitted');
    expect((await review('publish', 1)).status).toBe(409);
    expect((await review('publish', 2)).status).toBe(200);
    const published = await request(app)
      .get(endpoint)
      .set('Authorization', auth(clientId, 'client'));
    expect(published.body.versions).toHaveLength(2);
    expect(published.body.versions[0].review.score).toBe(75);
    expect(published.body.versions[1].review.action).toBe('revision');
    expect((await submit()).status).toBe(201);
    expect(
      (await request(app).delete(endpoint).set('Authorization', auth(therapistId, 'therapist')))
        .status,
    ).toBe(403);
    expect(
      (await request(app).delete(endpoint).set('Authorization', auth(clientId, 'client'))).status,
    ).toBe(200);
    const withdrawn = await request(app)
      .get(endpoint)
      .set('Authorization', auth(clientId, 'client'));
    expect(withdrawn.body.versions).toHaveLength(0);
    expect(withdrawn.body.assignment.status).toBe('assigned');
    expect(withdrawn.body.assignment.answer).toBeNull();
    // 3 lần nộp (exercise_submitted) + 1 lần yêu cầu nộp lại.
    expect(notify).toHaveBeenCalledTimes(4);
    expect(notify).toHaveBeenCalledWith(
      'exercise_revision_requested',
      expect.objectContaining({
        userId: clientId,
        actorId: therapistId,
        actionUrl: `/client/assignments/${exerciseId}/work`,
        data: expect.objectContaining({
          exerciseId,
          exerciseTitle: 'Private practice',
          reason: 'Practice feedback',
        }),
      }),
    );
    expect(notify).toHaveBeenCalledWith(
      'exercise_submitted',
      expect.objectContaining({
        userId: therapistId,
        actorId: clientId,
        actionUrl: `/therapist/assignments?exerciseId=${exerciseId}`,
      }),
    );
    notify.mockRestore();
  });
});
