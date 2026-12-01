import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  articles,
  clientProfiles,
  connectionRequests,
  exercises,
  moodLogs,
  users,
  supervisorCounselor,
  treatmentCurricula,
  therapySessions,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { DashboardService } from '../../dashboard/application/DashboardService.js';
import { IntakeService } from '../../intake/application/IntakeService.js';
import { SessionStudyService } from '../../treatment/application/SessionStudyService.js';
import {
  assertAssistantAccess,
  type AssistantActor,
  type AssistantCapability,
  type AssistantSource,
} from '../domain/assistantPolicy.js';

export interface AssistantInput {
  capability: AssistantCapability;
  clientId?: string;
  resourceId?: string;
  sessionNumber?: number;
  question?: string;
  sharedText?: string;
}
export class AssistantContext {
  constructor(private readonly db: Db) {}

  async assertClient(actor: AssistantActor, clientId: string): Promise<void> {
    if (actor.role === 'admin') throw AppError.forbidden();
    const [profile] = await this.db
      .select()
      .from(clientProfiles)
      .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));
    if (!profile) throw AppError.notFound('Hồ sơ');
    if (actor.role === 'client' && actor.id !== clientId) throw AppError.forbidden();
    if (actor.role === 'therapist' && profile.assignedCounselorId !== actor.id)
      throw AppError.forbidden('Khách hàng không thuộc phạm vi phụ trách của bạn.');
    if (actor.role === 'supervisor') {
      if (!profile.assignedCounselorId) throw AppError.forbidden();
      const [relation] = await this.db
        .select({ id: supervisorCounselor.id })
        .from(supervisorCounselor)
        .where(
          and(
            eq(supervisorCounselor.supervisorId, actor.id),
            eq(supervisorCounselor.counselorId, profile.assignedCounselorId),
            isNull(supervisorCounselor.deletedAt),
          ),
        );
      if (!relation) throw AppError.forbidden();
    }
  }

  async load(actor: AssistantActor, input: AssistantInput): Promise<AssistantSource[]> {
    assertAssistantAccess(actor, input.capability, input.clientId);
    const [account] = await this.db
      .select({ id: users.id, status: users.status, role: users.role })
      .from(users)
      .where(and(eq(users.id, actor.id), isNull(users.deletedAt)));
    if (!account || account.status !== 'active' || account.role !== actor.role)
      throw AppError.forbidden();
    const clientId = actor.role === 'client' ? actor.id : input.clientId;
    if (
      actor.role === 'supervisor' &&
      input.capability === 'intake' &&
      clientId &&
      input.resourceId
    ) {
      const [request] = await this.db
        .select({ id: connectionRequests.id })
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.id, input.resourceId),
            eq(connectionRequests.clientId, clientId),
            eq(connectionRequests.status, 'pending'),
            isNull(connectionRequests.deletedAt),
          ),
        );
      if (!request) throw AppError.forbidden();
      const intake = await new IntakeService(this.db).findByClientId(clientId);
      if (!intake) return [];
      return [
        {
          id: 'intake',
          label: 'Đánh giá ban đầu',
          href: '/supervisor/queue',
          updatedAt: intake.updatedAt,
          data: {
            broadGoal: intake.broadGoal,
            intakeText: intake.intakeText,
            phq9Score: intake.phq9Score,
            gad7Score: intake.gad7Score,
          },
        },
      ];
    }
    if (clientId) await this.assertClient(actor, clientId);
    const dashboard = new DashboardService(this.db);
    const now = new Date().toISOString();
    const source = (id: string, label: string, href: string, data: unknown): AssistantSource => ({
      id,
      label,
      href,
      data,
      updatedAt: now,
    });
    const base = `/${actor.role}`;
    const clientPath = (id: string) =>
      actor.role === 'client' ? '/client/sessions' : `${base}/clients/${encodeURIComponent(id)}`;
    const sources: AssistantSource[] = [];
    if (['overview', 'operations'].includes(input.capability) && !clientId) {
      const data =
        actor.role === 'therapist'
          ? { counts: (await dashboard.therapistDashboard(actor.id)).counts }
          : {
              scope:
                actor.role === 'admin'
                  ? 'Vận hành hệ thống; không có dữ liệu lâm sàng cá nhân.'
                  : 'Chỉ xem khách hàng và tham vấn viên trong phạm vi giám sát đã được cấp.',
              liveMetricsAvailable: false,
            };
      sources.push(source('dashboard', 'Tổng quan hiện tại', `${base}/dashboard`, data));
    }
    if (
      clientId &&
      ['overview', 'progress', 'intake', 'soap', 'safety'].includes(input.capability)
    ) {
      const data = await dashboard.clientDashboard(clientId);
      sources.push(
        source(
          'screening',
          'Đánh giá và tiến trình',
          actor.role === 'client'
            ? '/client/screening'
            : `${base}/clients/${encodeURIComponent(clientId)}`,
          {
            phq9History: data.phq9History.slice(0, 15),
            gad7History: data.gad7History.slice(0, 15),
            counts: data.counts,
          },
        ),
      );
      if (input.capability === 'overview') {
        const upcomingSessions = await this.db
          .select({
            id: therapySessions.id,
            scheduledAt: therapySessions.scheduledAt,
            title: therapySessions.title,
          })
          .top(5)
          .from(therapySessions)
          .where(
            and(
              eq(therapySessions.clientId, clientId),
              eq(therapySessions.status, 'scheduled'),
              isNull(therapySessions.deletedAt),
              gte(therapySessions.scheduledAt, now),
            ),
          )
          .orderBy(asc(therapySessions.scheduledAt));
        sources.push(
          source('next-steps', 'Lịch sắp tới và bước tiếp theo', clientPath(clientId), {
            upcomingSessions,
            activeEnrollments: data.counts.activeEnrollments,
          }),
        );
      }
      const moods = await this.db
        .select({ loggedOn: moodLogs.loggedOn, mood: moodLogs.mood, note: moodLogs.note })
        .top(30)
        .from(moodLogs)
        .where(and(eq(moodLogs.clientId, clientId), isNull(moodLogs.deletedAt)))
        .orderBy(desc(moodLogs.loggedOn));
      if (moods.length)
        sources.push(
          source(
            'moods',
            'Nhật ký 30 lần gần nhất',
            actor.role === 'client'
              ? '/client/mood'
              : `${base}/clients/${encodeURIComponent(clientId)}`,
            actor.role === 'client'
              ? moods
              : moods.map(({ loggedOn, mood }) => ({ loggedOn, mood })),
          ),
        );
      if (input.capability === 'overview') {
        const pendingExercises = await this.db
          .select({
            id: exercises.id,
            title: exercises.title,
            status: exercises.status,
            dueDate: exercises.dueDate,
          })
          .top(20)
          .from(exercises)
          .where(
            and(
              eq(exercises.clientId, clientId),
              inArray(exercises.status, ['assigned', 'in_progress']),
              isNull(exercises.deletedAt),
            ),
          )
          .orderBy(asc(exercises.dueDate), asc(exercises.id));
        sources.push(
          source(
            'pending-exercises',
            'Bài tập đang chờ hoàn thành',
            clientPath(clientId),
            pendingExercises,
          ),
        );
      }
      if (input.capability === 'intake') {
        const intake = await new IntakeService(this.db).findByClientId(clientId);
        if (intake)
          sources.push(
            source(
              'intake',
              'Đánh giá ban đầu',
              actor.role === 'client' ? '/client/intake' : clientPath(clientId),
              {
                broadGoal: intake.broadGoal,
                intakeText: intake.intakeText,
                phq9Score: intake.phq9Score,
                gad7Score: intake.gad7Score,
              },
            ),
          );
      }
    }
    if (input.capability === 'article' && input.resourceId) {
      const [article] = await this.db
        .select({
          id: articles.id,
          title: articles.title,
          body: articles.body,
          excerpt: articles.excerpt,
          updatedAt: articles.updatedAt,
        })
        .from(articles)
        .where(
          and(
            eq(articles.id, input.resourceId),
            eq(articles.published, true),
            isNull(articles.deletedAt),
          ),
        );
      if (!article) throw AppError.notFound('Bài viết');
      sources.push({
        ...source(
          `article:${article.id}`,
          article.title,
          `/articles/${encodeURIComponent(article.id)}`,
          article,
        ),
        updatedAt: article.updatedAt,
      });
    }
    if (input.capability === 'course' && input.resourceId) {
      const [curriculum] = await this.db
        .select()
        .from(treatmentCurricula)
        .where(
          and(eq(treatmentCurricula.id, input.resourceId), isNull(treatmentCurricula.deletedAt)),
        );
      if (!curriculum) throw AppError.notFound('Chương trình');
      if (actor.role === 'client') {
        await new SessionStudyService(this.db).assertClientEnrolled(
          actor.id,
          input.resourceId,
          true,
        );
      } else if (clientId) {
        await new SessionStudyService(this.db).assertClientEnrolled(
          clientId,
          input.resourceId,
          true,
        );
      } else if (
        curriculum.scope !== 'global' &&
        curriculum.authorCounselorId !== actor.id &&
        actor.role !== 'admin'
      ) {
        throw AppError.forbidden();
      }
      sources.push(
        source(
          'course',
          curriculum.title,
          actor.role === 'admin'
            ? '/admin/courses'
            : actor.role === 'therapist' && !clientId
              ? `${base}/courses/${encodeURIComponent(input.resourceId)}`
              : `${clientId ? clientPath(clientId) : `${base}/sessions`}/courses/${encodeURIComponent(input.resourceId)}`,
          {
            title: curriculum.title,
            subtitle: curriculum.subtitle,
            summary: curriculum.summary,
            level: curriculum.level,
            durationLabel: curriculum.durationLabel,
            outcomes: curriculum.outcomes,
            sessionCount: curriculum.sessionCount,
          },
        ),
      );
    }
    if (input.capability === 'lesson' && input.resourceId && input.sessionNumber) {
      const study = new SessionStudyService(this.db);
      if (actor.role === 'client')
        await study.assertClientEnrolled(actor.id, input.resourceId, true);
      else {
        const [curriculum] = await this.db
          .select()
          .from(treatmentCurricula)
          .where(
            and(eq(treatmentCurricula.id, input.resourceId), isNull(treatmentCurricula.deletedAt)),
          );
        if (!curriculum) throw AppError.notFound('Chương trình');
        if (
          curriculum.scope !== 'global' &&
          curriculum.authorCounselorId !== actor.id &&
          actor.role !== 'admin'
        ) {
          if (!clientId) throw AppError.forbidden();
          await study.assertClientEnrolled(clientId, input.resourceId, true);
        }
      }
      const lesson = await study.getStudyContent(input.resourceId, input.sessionNumber);
      let lessonPath = '/admin/courses';
      if (actor.role === 'client') {
        lessonPath = `/client/sessions/courses/${encodeURIComponent(input.resourceId)}?sessionNumber=${input.sessionNumber}`;
      } else if (clientId) {
        lessonPath = `${clientPath(clientId)}/courses/${encodeURIComponent(input.resourceId)}?sessionNumber=${input.sessionNumber}`;
      } else if (actor.role === 'therapist') {
        lessonPath = `/therapist/courses/${encodeURIComponent(input.resourceId)}`;
      } else if (actor.role === 'supervisor') {
        lessonPath = '/supervisor/clients';
      }
      sources.push(source('lesson', 'Nội dung buổi học', lessonPath, lesson));
    }
    if (['worksheet', 'feedback'].includes(input.capability) && input.resourceId) {
      const [exercise] = await this.db
        .select()
        .from(exercises)
        .where(and(eq(exercises.id, input.resourceId), isNull(exercises.deletedAt)));
      if (!exercise) throw AppError.notFound('Bài tập');
      await this.assertClient(actor, exercise.clientId);
      sources.push(
        source('exercise', exercise.title, clientPath(exercise.clientId), {
          title: exercise.title,
          description: exercise.description,
          ...(input.capability === 'feedback'
            ? { answer: exercise.answer, feedback: exercise.gradeFeedback }
            : {}),
        }),
      );
    }
    if (input.sharedText?.trim()) {
      sources.push(source('shared', 'Nội dung bạn chủ động chia sẻ', '', input.sharedText.trim()));
    }
    sources.push(
      source('account-guidance', 'Hướng dẫn theo vai trò đã xác thực', '', {
        role: actor.role,
        scope:
          'Chỉ tài khoản đang đăng nhập và tài nguyên đã được kiểm tra quyền; không có quyền đọc dữ liệu khác qua câu hỏi.',
        guidance:
          actor.role === 'client'
            ? 'Có thể chia sẻ cảm xúc, tự quan sát tình trạng và nhờ soạn nội dung để trao đổi với người phụ trách. AI không tự gửi thông báo hoặc kết luận chẩn đoán.'
            : actor.role === 'therapist'
              ? 'Hỗ trợ chuẩn bị buổi tham vấn, giao và chấm bài, theo dõi khách hàng được phân công. Đề xuất chuyên môn cần người phụ trách kiểm tra.'
              : actor.role === 'supervisor'
                ? 'Hỗ trợ điều phối, rà soát cảnh báo và xác minh sự cố trong phạm vi giám sát; không có dữ liệu ngoài tài nguyên đã cấp.'
                : 'Hỗ trợ quản trị nội dung, đọc nhật ký và xác minh sự cố vận hành, bảo mật; không được truy cập hồ sơ lâm sàng cá nhân.',
        limitations:
          'Chỉ trả lời và soạn gợi ý, không thực hiện thao tác, không có cấu hình nội bộ, thông tin xác thực hoặc lịch sử trò chuyện tài khoản khác. Nếu nguồn chưa mô tả thao tác cụ thể thì nói rõ chưa đủ thông tin.',
      }),
    );
    return sources;
  }
}
