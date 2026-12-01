import { describe, expect, it, vi } from 'vitest';
const dashboards = vi.hoisted(() => ({
  therapistDashboard: vi.fn(),
  supervisorDashboard: vi.fn(),
  clientDashboard: vi.fn(),
}));
vi.mock('../../../src/modules/dashboard/application/DashboardService.js', () => ({
  DashboardService: class {
    therapistDashboard = dashboards.therapistDashboard;
    supervisorDashboard = dashboards.supervisorDashboard;
    clientDashboard = dashboards.clientDashboard;
  },
}));
const study = vi.hoisted(() => ({ getStudyContent: vi.fn(), assertClientEnrolled: vi.fn() }));
vi.mock('../../../src/modules/treatment/application/SessionStudyService.js', () => ({
  SessionStudyService: class {
    getStudyContent = study.getStudyContent;
    assertClientEnrolled = study.assertClientEnrolled;
  },
}));
import { AssistantContext } from '../../../src/modules/ai/application/assistantContext.js';
import type { Db } from '../../../src/database/db.js';

function contextWithResults(results: unknown[][]) {
  const next = vi.fn<() => Promise<unknown[]>>();
  for (const rows of results) next.mockResolvedValueOnce(rows);
  const query = {
    from: vi.fn().mockReturnThis(),
    top: vi.fn().mockReturnThis(),
    where: next,
    orderBy: vi.fn().mockImplementation(() => next()),
  };
  return new AssistantContext({ select: () => query } as unknown as Db);
}

function contextWithProfiles(rows: unknown[]) {
  const query = { from: vi.fn().mockReturnThis(), where: vi.fn().mockResolvedValue(rows) };
  return new AssistantContext({ select: () => query } as unknown as Db);
}

describe('assistant context authorization', () => {
  it.each(['therapist', 'supervisor', 'admin'] as const)(
    'loads public course information for %s',
    async (role) => {
      const context = contextWithResults([
        [{ id: 'actor', status: 'active', role }],
        [
          {
            id: 'cur-1',
            scope: 'global',
            title: 'CBT',
            subtitle: 'Thực hành',
            outcomes: '["Hiểu CBT"]',
          },
        ],
      ]);
      const sources = await context.load(
        { id: 'actor', role },
        { capability: 'course', resourceId: 'cur-1' },
      );
      expect(sources[0]?.data).toMatchObject({ title: 'CBT', subtitle: 'Thực hành' });
    },
  );
  it('rejects a private curriculum owned by another therapist', async () => {
    const context = contextWithResults([
      [{ id: 'actor', status: 'active', role: 'therapist' }],
      [{ id: 'cur-1', scope: 'personal', authorCounselorId: 'other' }],
    ]);
    await expect(
      context.load(
        { id: 'actor', role: 'therapist' },
        { capability: 'course', resourceId: 'cur-1' },
      ),
    ).rejects.toThrow();
  });
  it('only shares operational counts for staff overview, without client identities or alert text', async () => {
    dashboards.therapistDashboard.mockResolvedValue({
      counts: { clients: 2, pendingAlerts: 1, upcomingSessions: 3 },
      clients: [{ id: 'private-client', anonCode: 'PRIVATE' }],
      pendingAlerts: [{ description: 'Sensitive clinical text' }],
      upcomingSessions: [{ clientId: 'private-client' }],
    });
    const context = contextWithProfiles([{ id: 't1', status: 'active', role: 'therapist' }]);
    const sources = await context.load({ id: 't1', role: 'therapist' }, { capability: 'overview' });
    expect(sources[0]?.data).toEqual({
      counts: { clients: 2, pendingAlerts: 1, upcomingSessions: 3 },
    });
  });
  it('loads aggregate operational data for administrators without a client identifier', async () => {
    dashboards.supervisorDashboard.mockResolvedValue({ counts: { clients: 12 } });
    const context = contextWithProfiles([{ id: 'a1', status: 'active', role: 'admin' }]);
    const sources = await context.load({ id: 'a1', role: 'admin' }, { capability: 'operations' });
    expect(sources).toHaveLength(2);
    expect(sources[0]?.data).toMatchObject({ liveMetricsAvailable: false });
    expect(sources[1]?.data).toMatchObject({ role: 'admin' });
  });
  it('denies administrators access to individual clinical records in the loader', async () => {
    const context = contextWithProfiles([{ assignedCounselorId: 't1' }]);
    await expect(context.assertClient({ id: 'a1', role: 'admin' }, 'c1')).rejects.toThrow();
  });
  it('only permits the assigned therapist and the client themselves', async () => {
    const context = contextWithProfiles([{ assignedCounselorId: 't1' }]);
    await expect(context.assertClient({ id: 't2', role: 'therapist' }, 'c1')).rejects.toThrow();
    await expect(
      context.assertClient({ id: 't1', role: 'therapist' }, 'c1'),
    ).resolves.toBeUndefined();
    await expect(context.assertClient({ id: 'c2', role: 'client' }, 'c1')).rejects.toThrow();
    await expect(context.assertClient({ id: 'c1', role: 'client' }, 'c1')).resolves.toBeUndefined();
  });
  it('allows a supervisor intake review only with a live connection request', async () => {
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ id: 's1', status: 'active', role: 'supervisor' }])
      .mockResolvedValueOnce([{ id: 'request-1' }])
      .mockResolvedValueOnce([
        {
          intakeText: 'Câu chuyện',
          broadGoal: 'Mục tiêu',
          phq9Score: 5,
          gad7Score: 2,
          updatedAt: '2026-11-27',
        },
      ]);
    const query = { from: vi.fn().mockReturnThis(), top: vi.fn().mockReturnThis(), where };
    const context = new AssistantContext({ select: () => query } as unknown as Db);
    const sources = await context.load(
      { id: 's1', role: 'supervisor' },
      { capability: 'intake', clientId: 'c1', resourceId: 'request-1' },
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]?.id).toBe('intake');
    expect(sources[0]?.data).toMatchObject({ intakeText: 'Câu chuyện' });
  });
  it('rejects intake review when the referenced request is no longer pending', async () => {
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ id: 's1', status: 'active', role: 'supervisor' }])
      .mockResolvedValueOnce([]);
    const query = { from: vi.fn().mockReturnThis(), where };
    const context = new AssistantContext({ select: () => query } as unknown as Db);
    await expect(
      context.load(
        { id: 's1', role: 'supervisor' },
        { capability: 'intake', clientId: 'c1', resourceId: 'request-1' },
      ),
    ).rejects.toThrow();
    expect(where).toHaveBeenCalledTimes(2);
  });
  it('loads only published article content and preserves its timestamp', async () => {
    const context = contextWithResults([
      [{ id: 'a1', status: 'active', role: 'admin' }],
      [{ id: 'article-1', title: 'CBT', body: 'Nội dung', updatedAt: '2026-11-27' }],
    ]);
    const sources = await context.load(
      { id: 'a1', role: 'admin' },
      { capability: 'article', resourceId: 'article-1' },
    );
    expect(sources[0]).toMatchObject({ id: 'article:article-1', updatedAt: '2026-11-27' });
  });
  it('rejects an unavailable article', async () => {
    const context = contextWithResults([[{ id: 'a1', status: 'active', role: 'admin' }], []]);
    await expect(
      context.load({ id: 'a1', role: 'admin' }, { capability: 'article', resourceId: 'missing' }),
    ).rejects.toThrow();
  });
  it('loads exercise answers for assigned staff feedback only', async () => {
    const context = contextWithResults([
      [{ id: 't1', status: 'active', role: 'therapist' }],
      [
        {
          clientId: 'c1',
          title: 'Bài tập',
          description: 'Đề bài',
          answer: 'Bài làm',
          gradeFeedback: null,
        },
      ],
      [{ assignedCounselorId: 't1' }],
    ]);
    const sources = await context.load(
      { id: 't1', role: 'therapist' },
      { capability: 'feedback', resourceId: 'e1' },
    );
    expect(sources[0]?.data).toMatchObject({ answer: 'Bài làm', description: 'Đề bài' });
    expect(sources[0]?.href).toBe('/therapist/clients/c1');
  });
  it('rejects a missing exercise', async () => {
    const context = contextWithResults([[{ id: 't1', status: 'active', role: 'therapist' }], []]);
    await expect(
      context.load(
        { id: 't1', role: 'therapist' },
        { capability: 'feedback', resourceId: 'missing' },
      ),
    ).rejects.toThrow();
  });
  it('does not expose any data for an inactive account', async () => {
    const context = contextWithProfiles([{ status: 'inactive', role: 'therapist' }]);
    await expect(
      context.load({ id: 't1', role: 'therapist' }, { capability: 'overview' }),
    ).rejects.toThrow();
  });
  it('requires an active supervisor relationship', async () => {
    await expect(
      contextWithResults([[{ assignedCounselorId: 't1' }], []]).assertClient(
        { id: 's1', role: 'supervisor' },
        'c1',
      ),
    ).rejects.toThrow();
    await expect(
      contextWithResults([[{ assignedCounselorId: 't1' }], [{ id: 'relation' }]]).assertClient(
        { id: 's1', role: 'supervisor' },
        'c1',
      ),
    ).resolves.toBeUndefined();
    await expect(
      contextWithProfiles([{ assignedCounselorId: null }]).assertClient(
        { id: 's1', role: 'supervisor' },
        'c1',
      ),
    ).rejects.toThrow();
  });
  it('includes only explicitly shared conversation text', async () => {
    const context = contextWithProfiles([{ id: 't1', status: 'active', role: 'therapist' }]);
    const sources = await context.load(
      { id: 't1', role: 'therapist' },
      { capability: 'conversation', sharedText: '  Đoạn được chọn  ' },
    );
    expect(sources.filter((source) => source.id !== 'account-guidance')).toHaveLength(1);
    expect(sources[0]?.data).toBe('Đoạn được chọn');
    expect(sources.find((source) => source.id === 'account-guidance')?.data).toMatchObject({
      role: 'therapist',
    });
  });
  it('includes upcoming sessions and enrollment progress in client overviews', async () => {
    const clientDashboard = vi.fn().mockResolvedValue({
      phq9History: [],
      gad7History: [],
      counts: {},
      upcomingSessions: [{ id: 's1', scheduledAt: '2026-12-01' }],
      enrollments: [{ id: 'en1' }],
    });
    Object.assign(dashboards, { clientDashboard });
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'c1', status: 'active', role: 'client' }])
      .mockResolvedValueOnce([{ assignedCounselorId: 't1' }])
      .mockReturnValueOnce({
        orderBy: vi.fn().mockResolvedValue([{ id: 's1', scheduledAt: '2026-12-01' }]),
      })
      .mockReturnValue({ orderBy: vi.fn().mockResolvedValue([]) });
    const query = { from: vi.fn().mockReturnThis(), top: vi.fn().mockReturnThis(), where };
    const context = new AssistantContext({ select: () => query } as unknown as Db);
    const sources = await context.load({ id: 'c1', role: 'client' }, { capability: 'overview' });
    expect(sources.find((item) => item.id === 'next-steps')?.data).toMatchObject({
      upcomingSessions: [{ id: 's1', scheduledAt: '2026-12-01' }],
    });
  });
  it('includes pending assignments when preparing an assigned client session', async () => {
    dashboards.clientDashboard.mockResolvedValue({ phq9History: [], gad7History: [], counts: {} });
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ id: 't1', status: 'active', role: 'therapist' }])
      .mockResolvedValueOnce([{ assignedCounselorId: 't1' }])
      .mockReturnValueOnce({ orderBy: () => Promise.resolve([]) })
      .mockReturnValueOnce({ orderBy: () => Promise.resolve([]) })
      .mockReturnValueOnce({
        orderBy: () =>
          Promise.resolve([
            { id: 'e1', title: 'Nhật ký suy nghĩ', status: 'assigned', dueDate: '2026-12-01' },
          ]),
      });
    const query = { from: vi.fn().mockReturnThis(), top: vi.fn().mockReturnThis(), where };
    const context = new AssistantContext({ select: () => query } as unknown as Db);
    const sources = await context.load(
      { id: 't1', role: 'therapist' },
      { capability: 'overview', clientId: 'c1' },
    );
    expect(sources.find((item) => item.id === 'next-steps')?.href).toBe('/therapist/clients/c1');
    expect(sources.find((item) => item.id === 'pending-exercises')?.href).toBe(
      '/therapist/clients/c1',
    );
    expect(sources.find((item) => item.id === 'pending-exercises')?.data).toEqual([
      { id: 'e1', title: 'Nhật ký suy nghĩ', status: 'assigned', dueDate: '2026-12-01' },
    ]);
  });
  it.each([
    ['client', '/client/sessions/courses/course-1?sessionNumber=1'],
    ['therapist', '/therapist/courses/course-1'],
    ['supervisor', '/supervisor/clients/c1/courses/course-1?sessionNumber=1'],
    ['admin', '/admin/courses'],
  ] as const)('uses an existing lesson route for %s', async (role, expected) => {
    dashboards.clientDashboard.mockResolvedValue({ phq9History: [], gad7History: [], counts: {} });
    study.getStudyContent.mockResolvedValue({ title: 'Lesson' });
    const context = contextWithResults([
      [{ id: 'actor', status: 'active', role }],
      ...(role === 'supervisor'
        ? [[{ assignedCounselorId: 't1' }], [{ id: 'relation' }]]
        : role === 'client'
          ? [[{ assignedCounselorId: 't1' }]]
          : []),
      ...(role === 'client' ? [] : [[{ id: 'course-1', scope: 'global' }]]),
    ]);
    const sources = await context.load(
      { id: 'actor', role },
      {
        capability: 'lesson',
        resourceId: 'course-1',
        sessionNumber: 1,
        ...(role === 'supervisor' ? { clientId: 'c1' } : {}),
      },
    );
    expect(sources.find((source) => source.id === 'lesson')?.href).toBe(expected);
  });
  it('links client intake sources to the intake wizard', async () => {
    dashboards.clientDashboard.mockResolvedValue({ phq9History: [], gad7History: [], counts: {} });
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'c1', status: 'active', role: 'client' }])
      .mockResolvedValueOnce([{ assignedCounselorId: 't1' }])
      .mockReturnValueOnce({ orderBy: () => Promise.resolve([]) })
      .mockResolvedValueOnce([{ intakeText: 'Story', broadGoal: 'Goal' }]);
    const query = { from: vi.fn().mockReturnThis(), top: vi.fn().mockReturnThis(), where };
    const context = new AssistantContext({ select: () => query } as unknown as Db);
    const sources = await context.load({ id: 'c1', role: 'client' }, { capability: 'intake' });
    expect(sources.find((source) => source.id === 'intake')?.href).toBe('/client/intake');
  });
  it('requires an actual profile', async () => {
    await expect(
      contextWithProfiles([]).assertClient({ id: 'c1', role: 'client' }, 'c1'),
    ).rejects.toThrow();
  });
});
