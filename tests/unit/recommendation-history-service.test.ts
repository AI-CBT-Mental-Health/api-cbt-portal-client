/**
 * `RecommendationHistoryService` — đọc lịch sử gợi ý AI bằng db.
 *
 * Dùng db giả lập tối thiểu: `select().top(n).from(table).where(cond)` trả
 * Promise, còn `select().from(table).where(cond)` hỗ trợ `orderBy/offset/fetch`
 * và `count()`/`innerJoin`.
 */
import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/core/errors/AppError.js';
import { RecommendationHistoryService } from '../../src/modules/matching/application/RecommendationHistoryService.js';

interface FakeRun {
  id: string;
  clientId: string;
  intakeVersionId: string;
  status: string;
  createdAt: string;
}
interface FakeChoice {
  id: string;
  runId: string;
  counselorId: string;
  rank: number;
  explanation: string;
  profileSnapshot: string;
}

function fakeDb(runs: FakeRun[], choices: FakeChoice[]) {
  const camel = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  /** Rút {key, value} từ SQL của drizzle `eq()`/`and()` để lọc row giả lập. */
  const conditionsOf = (sql: unknown, out: { key: string; value: unknown }[] = []) => {
    const chunks = (sql as { queryChunks?: unknown[] })?.queryChunks ?? [];
    for (const chunk of chunks) {
      const maybeColumn = chunk as { name?: string; table?: unknown };
      const maybeParam = chunk as { value?: unknown; encoder?: unknown };
      if (maybeColumn?.table && typeof maybeColumn.name === 'string') {
        out.push({ key: camel(maybeColumn.name), value: undefined });
      } else if (maybeParam && 'value' in maybeParam && 'encoder' in maybeParam) {
        const last = out[out.length - 1];
        if (last && last.value === undefined) last.value = maybeParam.value;
      } else if (chunk && typeof chunk === 'object') {
        conditionsOf(chunk, out);
      }
    }
    return out;
  };
  const filter = (rows: Record<string, unknown>[], condition: unknown) => {
    if (!condition) return rows;
    const conditions = conditionsOf(condition);
    if (conditions.length === 0) return rows;
    return rows.filter((row) => conditions.every(({ key, value }) => row[key] === value));
  };
  const dataset = (table: unknown) =>
    'intakeVersionId' in (table as object)
      ? (runs as unknown as Record<string, unknown>[])
      : (choices as unknown as Record<string, unknown>[]);

  return {
    select: (columns?: Record<string, unknown>) => {
      const isCount = !!columns && 'total' in columns;
      const shape = (rows: Record<string, unknown>[]) =>
        isCount ? [{ total: rows.length }] : rows;
      return {
        top: (n: number) => ({
          from: (table: unknown) => ({
            where: (condition: unknown) =>
              Promise.resolve(shape(filter(dataset(table), condition)).slice(0, n)),
          }),
        }),
        from: (table: unknown) => {
          const chain = {
            where: (condition: unknown) => {
              const matched = filter(dataset(table), condition);
              const ordered = Object.assign([...matched] as unknown[], {
                offset: (skip: number) => ({
                  fetch: (take: number) => Promise.resolve(matched.slice(skip, skip + take)),
                }),
              });
              return Object.assign(
                {},
                chain,
                { orderBy: () => ordered },
                {
                  then: (resolve: (rows: unknown[]) => unknown) => resolve(shape(matched)),
                },
              );
            },
            orderBy: () => dataset(table),
            then: (resolve: (rows: unknown[]) => unknown) => resolve(shape(dataset(table))),
          };
          return chain;
        },
      };
    },
  } as never;
}

const run = (id: string, intakeVersionId = 'iv-1', clientId = 'client-1'): FakeRun => ({
  id,
  clientId,
  intakeVersionId,
  status: 'ready',
  createdAt: '2026-12-01T00:00:00.000Z',
});
const choice = (runId: string, counselorId = 'ther-1', rank = 1): FakeChoice => ({
  id: `ch-${runId}-${rank}`,
  runId,
  counselorId,
  rank,
  explanation: `Lý do ${rank}`,
  profileSnapshot: JSON.stringify({ specialty: ['Lo âu'] }),
});

describe('RecommendationHistoryService.findChoice', () => {
  it('trả run + choice khi khớp client, run, version, counselor', async () => {
    const service = new RecommendationHistoryService(
      fakeDb([run('run-1')], [choice('run-1')]),
    );
    const found = await service.findChoice({
      clientId: 'client-1',
      recommendationRunId: 'run-1',
      intakeVersionId: 'iv-1',
      counselorId: 'ther-1',
    });
    expect(found.run.id).toBe('run-1');
    expect(found.choice.counselorId).toBe('ther-1');
  });

  it('ném AppError NOT_FOUND khi run không thuộc client', async () => {
    const service = new RecommendationHistoryService(fakeDb([run('run-1')], [choice('run-1')]));
    await expect(
      service.findChoice({
        clientId: 'client-2',
        recommendationRunId: 'run-1',
        counselorId: 'ther-1',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('ném AppError khi counselor không có trong run', async () => {
    const service = new RecommendationHistoryService(fakeDb([run('run-1')], [choice('run-1')]));
    await expect(
      service.findChoice({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        counselorId: 'ther-2',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('requireCurrent=true từ chối run không thuộc intakeVersionId truyền vào', async () => {
    const service = new RecommendationHistoryService(fakeDb([run('run-1')], [choice('run-1')]));
    await expect(
      service.findChoice({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        intakeVersionId: 'iv-2',
        counselorId: 'ther-1',
        requireCurrent: true,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('requireCurrent=false chấp nhận lịch sử nhưng vẫn lọc theo counselor', async () => {
    const service = new RecommendationHistoryService(fakeDb([run('run-1')], [choice('run-1')]));
    const found = await service.findChoice({
      clientId: 'client-1',
      recommendationRunId: 'run-1',
      counselorId: 'ther-1',
      requireCurrent: false,
    });
    expect(found.run.id).toBe('run-1');
  });
});

describe('RecommendationHistoryService.listByClient', () => {
  it('phân trang run theo client, parse profileSnapshot của choice', async () => {
    const runs = [run('run-1'), run('run-2')];
    const choices = [choice('run-1', 'ther-1', 1), choice('run-1', 'ther-2', 2), choice('run-2', 'ther-1', 1)];
    const service = new RecommendationHistoryService(fakeDb(runs, choices));

    const page = await service.listByClient('client-1', 1, 1);
    expect(page.total).toBe(2);
    expect(page.page).toBe(1);
    expect(page.limit).toBe(1);
    expect(page.runs).toHaveLength(1);
    expect(page.runs[0]!.id).toBe('run-1');
    expect(page.runs[0]!.choices).toHaveLength(2);
    expect(page.runs[0]!.choices[0]!.profileSnapshot).toEqual({ specialty: ['Lo âu'] });
  });

  it('không trả run của client khác', async () => {
    const service = new RecommendationHistoryService(
      fakeDb([run('run-1'), run('run-9', 'iv-1', 'client-9')], [choice('run-1'), choice('run-9')]),
    );
    const page = await service.listByClient('client-1');
    expect(page.runs.map((r) => r.id)).toEqual(['run-1']);
    expect(page.total).toBe(1);
  });
});
