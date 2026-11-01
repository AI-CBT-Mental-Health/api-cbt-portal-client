import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from 'bcryptjs';
import { eq, inArray } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { encodeJson } from './json.js';
import type { Db } from '../db.js';
import {
  adminProfiles,
  alerts,
  abcRecords,
  behavioralActivations,
  caseConceptualizations,
  chatMessages,
  chatSystemEvents,
  chatThreads,
  clientIntakes,
  clientProfiles,
  connectionRequests,
  dataRetentionPolicies,
  exercises,
  enrollments,
  exposureHierarchies,
  gad7Assessments,
  gad7Responses,
  maintenancePlans,
  moodLogs,
  notificationLogs,
  notificationPreferences,
  phq9Assessments,
  phq9Responses,
  problemLists,
  problemSolvingRecords,
  quizzes,
  quizAssignments,
  quizQuestions,
  relaxationPracticeLogs,
  recurringRules,
  safetyPlans,
  sessionReviews,
  suicideRiskAssessments,
  supervisorCounselor,
  supervisorProfiles,
  therapySessions,
  thoughtRecords,
  treatmentCurricula,
  users,
} from '../drizzle/schema.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = resolve(HERE, './fixtures/data');
const now = () => new Date().toISOString();
const read = <T>(name: string): T =>
  JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), 'utf8')) as T;
const json = (value: unknown) => encodeJson(value ?? []);

function resolveCounselorId(counselorId: string, counselors: CounselorFixture[]): string {
  const exists = counselors.some((counselor) => counselor.id === counselorId);
  return `seed-${exists ? counselorId : (counselors[0]?.id ?? 't-001')}`;
}

interface ClientFixture {
  id: string;
  fullName: string;
  email: string;
  age: number;
  gender: string;
  occupation: string;
  status: string;
  assignedCounselorId: string;
  phq9Score: number;
  severity: string;
  totalSessions: number;
  anonCode: string;
}
interface CounselorFixture {
  id: string;
  fullName: string;
  title: string;
  specialty: string[];
  rating: number;
  totalSessions: number;
  pricePerSession: number;
  experience: number;
  bio: string;
  approach: string;
  languages: string;
  certifications: string[];
  education: unknown[];
  populationSuitability: string[];
  crisisCompetent: boolean;
  maxSeverity: string;
  treatmentModalities: string[];
  sessionFormats: string[];
  location: string;
  responseTime: string;
}
interface SessionFixture {
  id: string;
  clientId: string;
  counselorId: string;
  courseId: string;
  sessionNumber: number;
  scheduledAt: string;
  duration: number;
  status: string;
  type: string;
  title: string;
}
interface MoodFixture {
  id: string;
  clientId: string;
  date: string;
  mood: number;
  energy: number;
  anxiety: number;
  sleep: number;
  note: string;
}
interface QuizFixture {
  id: string;
  title: string;
  description: string;
  passingScore: number;
  showFeedback: string;
  questions: Array<Record<string, unknown>>;
}

export async function seedDomain(db: Db): Promise<Record<string, number>> {
  const timestamp = now();
  const passwordHash = await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS);
  const clients = read<{ clients: ClientFixture[] }>('clients').clients;
  const counselors = read<{ counselors: CounselorFixture[] }>('counselors').counselors;
  const sessions = read<{ sessions: SessionFixture[] }>('sessions').sessions;
  const moods = read<{ moods: MoodFixture[] }>('moods').moods;
  const quizFixture = read<{ quizzes: QuizFixture[]; assignments: Array<Record<string, unknown>> }>(
    'quiz-assignments',
  );
  const clientUserIds = clients.map((client) => `seed-user-${client.id}`);
  const supervisorId = 'seed-supervisor-001';
  const allUsers = [
    ...clients.map((client) => ({
      id: `seed-user-${client.id}`,
      email: client.email,
      fullName: client.fullName,
      role: 'client' as const,
    })),
    ...counselors.map((counselor) => ({
      id: `seed-${counselor.id}`,
      email: `${counselor.id}@cbt.vn`,
      fullName: counselor.fullName,
      role: 'therapist' as const,
    })),
    {
      id: supervisorId,
      email: 'supervisor@cbt.vn',
      fullName: 'TS. Nguyễn Thu Hà',
      role: 'supervisor' as const,
    },
  ];
  const existing = new Set(
    (
      await db
        .select({ id: users.id })
        .from(users)
        .where(
          inArray(
            users.id,
            allUsers.map((user) => user.id),
          ),
        )
    ).map((row) => row.id),
  );
  const missingUsers = allUsers.filter((user) => !existing.has(user.id));
  if (missingUsers.length)
    await db.insert(users).values(
      missingUsers.map((user) => ({
        ...user,
        passwordHash,
        status: 'active' as const,
        joinedAt: timestamp,
        avatar:
          user.role === 'therapist'
            ? `/api/v1/media/portraits/portrait-counselor-${Math.max(1, counselors.findIndex((counselor) => user.id === `seed-${counselor.id}`) + 1)}.jpg`
            : `/api/v1/media/portraits/portrait-client-${Number(user.id.replace(/\D/g, '')) || 1}.jpg`,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );

  const existingClientProfiles = new Set(
    (
      await db
        .select({ userId: clientProfiles.userId })
        .from(clientProfiles)
        .where(inArray(clientProfiles.userId, clientUserIds))
    ).map((row) => row.userId),
  );
  const clientRows = clients
    .filter((client) => !existingClientProfiles.has(`seed-user-${client.id}`))
    .map((client) => ({
      id: `profile-${client.id}`,
      userId: `seed-user-${client.id}`,
      age: client.age,
      gender: client.gender,
      occupation: client.occupation,
      status: client.status,
      phq9Score: client.phq9Score,
      severity: client.severity.replace('_', '-'),
      totalSessions: client.totalSessions,
      anonCode: client.anonCode,
      assignedCounselorId: resolveCounselorId(client.assignedCounselorId, counselors),
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
  if (clientRows.length) await db.insert(clientProfiles).values(clientRows);
  const existingSuper = await db
    .select({ id: supervisorProfiles.id })
    .from(supervisorProfiles)
    .where(eq(supervisorProfiles.userId, supervisorId));
  if (!existingSuper.length)
    await db.insert(supervisorProfiles).values({
      id: 'profile-supervisor-001',
      userId: supervisorId,
      title: 'Giám sát viên lâm sàng',
      bio: 'Giám sát chuyên môn CBT và an toàn người bệnh.',
      specialties: json(['CBT', 'Clinical Safety']),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  const existingAdmin = await db
    .select({ id: adminProfiles.id })
    .from(adminProfiles)
    .where(eq(adminProfiles.userId, 'demo-admin'));
  if (!existingAdmin.length)
    await db.insert(adminProfiles).values({
      id: 'profile-admin-001',
      userId: 'demo-admin',
      department: 'Clinical Operations',
      note: 'Tài khoản quản trị seed',
      createdAt: timestamp,
      updatedAt: timestamp,
    });

  const existingSupervisorLinks = await db
    .select({ id: supervisorCounselor.id })
    .from(supervisorCounselor);
  if (!existingSupervisorLinks.length)
    await db.insert(supervisorCounselor).values(
      counselors.slice(0, 4).map((counselor, index) => ({
        id: `sc-${index + 1}`,
        supervisorId,
        counselorId: `seed-${counselor.id}`,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );

  const curriculumId = 'curriculum-depression-cbt';
  const existingCurriculum = await db
    .select({ id: treatmentCurricula.id })
    .from(treatmentCurricula)
    .where(eq(treatmentCurricula.id, curriculumId));
  if (!existingCurriculum.length)
    await db.insert(treatmentCurricula).values({
      id: curriculumId,
      title: 'CBT thực hành cho trầm cảm',
      shortTitle: 'CBT Depression',
      summary: 'Chương trình 8 buổi dựa trên CBT ngắn hạn.',
      sessionCount: 8,
      sessionDurationMin: 50,
      format: 'video',
      scope: 'global',
      isListing: false,
      minSeverity: 'mild',
      maxSeverity: 'severe',
      techniques: json(['thought-record', 'behavioral-activation']),
      targetSpecialty: json(['depression']),
      populationSuitability: json(['adults']),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  const existingEnrollments = await db.select({ id: enrollments.id }).from(enrollments);
  if (!existingEnrollments.length)
    await db.insert(enrollments).values(
      clients.slice(0, 4).map((client, index) => ({
        id: `enrollment-${index + 1}`,
        clientId: `seed-user-${client.id}`,
        curriculumId,
        counselorId: resolveCounselorId(client.assignedCounselorId, counselors),
        status: index === 3 ? 'completed' : 'active',
        progress: [62, 38, 76, 100][index],
        startedAt: '2026-09-01T08:00:00.000Z',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  const existingSessions = await db.select({ id: therapySessions.id }).from(therapySessions);
  if (!existingSessions.length)
    await db.insert(therapySessions).values(
      sessions.map((session) => ({
        id: session.id,
        clientId: `seed-user-${session.clientId}`,
        clientName: clients.find((client) => client.id === session.clientId)?.fullName,
        counselorId: resolveCounselorId(session.counselorId, counselors),
        courseId: curriculumId,
        sessionNumber: session.sessionNumber,
        title: session.title,
        scheduledAt: session.scheduledAt,
        durationMin: session.duration,
        status: session.status === 'in-progress' ? 'in_progress' : session.status,
        type: session.type,
        notes:
          session.status === 'completed' ? 'Đã hoàn thành mục tiêu và giao bài tập về nhà.' : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  const existingMoods = await db.select({ id: moodLogs.id }).from(moodLogs);
  if (!existingMoods.length)
    await db.insert(moodLogs).values(
      moods.map((mood) => ({
        id: mood.id,
        clientId: `seed-user-${mood.clientId}`,
        loggedOn: mood.date,
        mood: mood.mood,
        energy: mood.energy,
        anxiety: mood.anxiety,
        sleep: mood.sleep,
        note: mood.note,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );

  const existingAssessments = await db.select({ id: phq9Assessments.id }).from(phq9Assessments);
  if (!existingAssessments.length) {
    await db.insert(phq9Assessments).values(
      clients.map((client) => ({
        id: `phq9-${client.id}`,
        clientId: `seed-user-${client.id}`,
        score: client.phq9Score,
        severity: client.severity.replace('_', '-'),
        crisis: false,
        assessedAt: '2026-09-28T14:00:00.000Z',
        assessedBy: resolveCounselorId(client.assignedCounselorId, counselors),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(phq9Responses).values(
      clients.flatMap((client) =>
        Array.from({ length: 9 }, (_, index) => ({
          id: `phq9-${client.id}-r${index + 1}`,
          assessmentId: `phq9-${client.id}`,
          questionNumber: index + 1,
          value: index < client.phq9Score % 9 ? 2 : index < 3 ? 1 : 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      ),
    );
    await db.insert(gad7Assessments).values(
      clients.map((client) => ({
        id: `gad7-${client.id}`,
        clientId: `seed-user-${client.id}`,
        score: Math.min(21, Math.max(3, client.phq9Score - 1)),
        severity: 'moderate',
        assessedAt: '2026-09-28T14:10:00.000Z',
        assessedBy: resolveCounselorId(client.assignedCounselorId, counselors),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(gad7Responses).values(
      clients.flatMap((client) =>
        Array.from({ length: 7 }, (_, index) => ({
          id: `gad7-${client.id}-r${index + 1}`,
          assessmentId: `gad7-${client.id}`,
          questionNumber: index + 1,
          value: index < 2 ? 2 : 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      ),
    );
  }

  const existingClinical = await db.select({ id: thoughtRecords.id }).from(thoughtRecords);
  if (!existingClinical.length) {
    await db.insert(thoughtRecords).values(
      clients.map((client, index) => ({
        id: `thought-${client.id}`,
        clientId: `seed-user-${client.id}`,
        kind: '7col',
        event: [
          'Email công việc đến muộn',
          'Chuẩn bị thuyết trình',
          'Mâu thuẫn gia đình',
          'Khó ngủ',
          'Thi cuối kỳ',
        ][index],
        automaticThoughts: 'Mình sẽ không làm tốt và mọi người sẽ thất vọng.',
        emotions: 'Lo lắng, buồn',
        moodBefore: 72,
        moodAfter: 45,
        evidenceFor: 'Đã từng mắc lỗi trước đây.',
        evidenceAgainst: 'Mình đã chuẩn bị và từng xử lý tốt tình huống tương tự.',
        balancedThoughts: 'Một lỗi không quyết định toàn bộ năng lực của mình.',
        createdBy: resolveCounselorId(client.assignedCounselorId, counselors),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(abcRecords).values(
      clients.map((client) => ({
        id: `abc-${client.id}`,
        clientId: `seed-user-${client.id}`,
        activatingEvent: 'Nhận phản hồi khó từ người khác',
        thoughts: 'Mình không đủ năng lực.',
        consequencesEmotions: 'Lo lắng',
        consequencesBehaviors: 'Trì hoãn',
        dAlternativeEmotions: 'Bình tĩnh hơn',
        dAlternativeBehaviors: 'Chia nhỏ việc cần làm',
        taskType: 'original',
        createdBy: resolveCounselorId(client.assignedCounselorId, counselors),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(problemLists).values(
      clients.map((client) => ({
        id: `problem-${client.id}`,
        clientId: `seed-user-${client.id}`,
        item: 'Duy trì lịch ngủ và thói quen tự chăm sóc',
        priority: 2,
        status: 'open',
        goalLinked: 'Tăng năng lượng ban ngày',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(problemSolvingRecords).values(
      clients.map((client) => ({
        id: `solve-${client.id}`,
        clientId: `seed-user-${client.id}`,
        solvedStep: 'L',
        situation: 'Khó duy trì thói quen mới',
        optionsConsidered: json(['Nhắc lịch', 'Rủ bạn đồng hành', 'Bắt đầu 10 phút']),
        chosenSolution: 'Bắt đầu 10 phút mỗi ngày',
        implementationStatus: 'in_progress',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(behavioralActivations).values(
      clients.map((client) => ({
        id: `ba-${client.id}`,
        clientId: `seed-user-${client.id}`,
        activity: 'Đi bộ 20 phút và gọi cho người hỗ trợ',
        mastery: 6,
        pleasure: 7,
        isCompleted: true,
        completedAt: '2026-10-01T18:00:00.000Z',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(exposureHierarchies).values(
      clients.slice(0, 3).map((client, index) => ({
        id: `exposure-${client.id}`,
        clientId: `seed-user-${client.id}`,
        site: ['Gọi điện cho đồng nghiệp', 'Phát biểu trong nhóm', 'Đi thang máy'][index],
        situationalType: 'in-vivo',
        sudsBefore: 35 + index * 10,
        sudsAfter: 20 + index * 5,
        sudsPeak: 55 + index * 10,
        isCompleted: true,
        exerciseDate: '2026-10-02T10:00:00.000Z',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(relaxationPracticeLogs).values(
      clients.map((client) => ({
        id: `relax-${client.id}`,
        clientId: `seed-user-${client.id}`,
        technique: 'deep-breathing',
        durationMin: 10,
        practicedAt: '2026-10-02T20:00:00.000Z',
        selfRatedRelief: 7,
        note: 'Thực hành trước khi ngủ.',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(caseConceptualizations).values(
      clients.slice(0, 4).map((client) => ({
        id: `case-${client.id}`,
        clientId: `seed-user-${client.id}`,
        counselorId: resolveCounselorId(client.assignedCounselorId, counselors),
        earlyExperiences: 'Áp lực thành tích từ nhỏ.',
        environmentalStressors: json(['Công việc', 'Giấc ngủ']),
        coreBeliefs: json(['Mình phải hoàn hảo mới đáng được công nhận']),
        automaticThoughts: json(['Mình sẽ thất bại']),
        hypothesis: 'Vòng lặp né tránh củng cố lo âu.',
        treatmentPlan: json(['Thought record', 'Behavioral activation', 'Exposure']),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  }

  const existingQuizzes = await db.select({ id: quizzes.id }).from(quizzes);
  if (!existingQuizzes.length) {
    await db.insert(quizzes).values(
      quizFixture.quizzes.map((quiz) => ({
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        passingScore: quiz.passingScore,
        showFeedback: quiz.showFeedback,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(quizQuestions).values(
      quizFixture.quizzes.flatMap((quiz) =>
        quiz.questions.map((question) => ({
          id: String(question.id),
          quizId: quiz.id,
          type: String(question.type),
          prompt: String(question.prompt),
          points: Number(question.points ?? 1),
          explanation: question.explanation
            ? typeof question.explanation === 'string'
              ? question.explanation
              : null
            : null,
          topic: quiz.title,
          scope: 'global',
          payload: json(question),
          createdBy: 'demo-admin',
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      ),
    );
    await db.insert(quizAssignments).values(
      quizFixture.assignments.map((assignment, index) => ({
        id: String(assignment.id),
        therapistId: 'seed-t-001',
        clientId: `seed-user-${['c-001', 'c-002', 'c-003'][index % 3]}`,
        clientName:
          typeof assignment.clientName === 'string' ? assignment.clientName : 'Client demo',
        courseId: curriculumId,
        sessionId: Number(assignment.sessionId ?? 1),
        quizId: String(assignment.quizId),
        dueDate: String(assignment.dueDate),
        status: assignment.status === 'overdue' ? 'assigned' : String(assignment.status),
        score: assignment.score == null ? null : Number(assignment.score),
        maxScore: assignment.maxScore == null ? null : Number(assignment.maxScore),
        completedAt: assignment.completedAt
          ? typeof assignment.completedAt === 'string'
            ? assignment.completedAt
            : null
          : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  }

  const existingExercises = await db.select({ id: exercises.id }).from(exercises);
  if (!existingExercises.length)
    await db.insert(exercises).values(
      clients.flatMap((client, index) =>
        Array.from({ length: 3 }, (_, item) => ({
          id: `exercise-${client.id}-${item + 1}`,
          clientId: `seed-user-${client.id}`,
          counselorId: resolveCounselorId(client.assignedCounselorId, counselors),
          title:
            ['Thought record', 'Activity schedule', 'Breathing practice'][item] ?? 'CBT practice',
          description: 'Bài tập CBT thực hành giữa các buổi.',
          dueDate: `2026-10-${String(5 + index).padStart(2, '0')}`,
          sessionId: sessions[index % sessions.length]?.id,
          status: item === 0 ? 'submitted' : 'assigned',
          submittedAt: item === 0 ? '2026-10-03T10:00:00.000Z' : null,
          answer: item === 0 ? json({ completed: true }) : null,
          gradeScore: item === 0 ? 85 : null,
          gradeFeedback: item === 0 ? 'Làm tốt, tiếp tục ghi nhận bằng chứng.' : null,
          gradedBy: item === 0 ? resolveCounselorId(client.assignedCounselorId, counselors) : null,
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      ),
    );

  const existingThreads = await db.select({ id: chatThreads.id }).from(chatThreads);
  if (!existingThreads.length) {
    await db.insert(chatThreads).values(
      clients.slice(0, 4).map((client) => ({
        id: `thread-${client.id}`,
        clientId: `seed-user-${client.id}`,
        counselorId: resolveCounselorId(client.assignedCounselorId, counselors),
        supervisorId: null,
        kind: 'care',
        clientAlias: `Client ${client.id.slice(-3)}`,
        lastMessageAt: '2026-10-03T10:00:00.000Z',
        clientUnreadCount: 0,
        counselorUnreadCount: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(chatMessages).values(
      clients.slice(0, 4).flatMap((client) => [
        {
          id: `message-${client.id}-1`,
          threadId: `thread-${client.id}`,
          senderId: `seed-user-${client.id}`,
          senderRole: 'client',
          body: 'Em muốn trao đổi về bài tập tuần này.',
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        {
          id: `message-${client.id}-2`,
          threadId: `thread-${client.id}`,
          senderId: resolveCounselorId(client.assignedCounselorId, counselors),
          senderRole: 'counselor',
          body: 'Mình cùng xem lại từng bước nhé.',
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ]),
    );
    await db.insert(chatSystemEvents).values([
      {
        id: 'chat-event-001',
        threadId: 'thread-c-001',
        kind: 'session',
        title: 'Buổi trị liệu đã hoàn thành',
        linkTarget: '/client/sessions/sess-003',
        createdBy: 'seed-t-001',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  }

  const existingPrefs = await db
    .select({ id: notificationPreferences.id })
    .from(notificationPreferences);
  if (!existingPrefs.length) {
    await db.insert(notificationPreferences).values(
      allUsers.map((user) => ({
        id: `notification-pref-${user.id}`,
        userId: user.id,
        emailEnabled: true,
        smsEnabled: false,
        webPushEnabled: true,
        inAppEnabled: true,
        locale: 'vi',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
    await db.insert(notificationLogs).values(
      clients.slice(0, 5).map((client, index) => ({
        id: `notification-${index + 1}`,
        userId: `seed-user-${client.id}`,
        eventType: 'therapy_session_reminder',
        channel: 'in_app',
        status: 'delivered',
        sentAt: timestamp,
        deliveredAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  }
  const existingRetention = await db
    .select({ id: dataRetentionPolicies.id })
    .from(dataRetentionPolicies);
  if (!existingRetention.length)
    await db.insert(dataRetentionPolicies).values([
      {
        id: 'retention-clinical-001',
        entity: 'clinical_records',
        retentionDays: 2555,
        action: 'archive',
        isMedical: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'retention-chat-001',
        entity: 'chat_messages',
        retentionDays: 730,
        action: 'archive',
        isMedical: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);

  if (!(await db.select({ id: alerts.id }).from(alerts)).length)
    await db.insert(alerts).values([
      {
        id: 'alert-c-001',
        clientId: 'seed-user-c-001',
        counselorId: 'seed-t-001',
        severity: 'medium',
        type: 'clinical_review',
        title: 'Cần rà soát tiến triển PHQ-9',
        description: 'Điểm PHQ-9 còn ở mức trung bình nặng.',
        triggeredAt: timestamp,
        status: 'acknowledged',
        assignedTo: 'seed-t-001',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  if (!(await db.select({ id: connectionRequests.id }).from(connectionRequests)).length)
    await db.insert(connectionRequests).values(
      clients.slice(0, 3).map((client, index) => ({
        id: `connection-${index + 1}`,
        clientId: `seed-user-${client.id}`,
        counselorId: resolveCounselorId(client.assignedCounselorId, counselors),
        status: 'approved',
        message: 'Mong muốn được đồng hành theo CBT.',
        proposedAt: timestamp,
        respondedAt: timestamp,
        origin: 'client',
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  if (!(await db.select({ id: clientIntakes.id }).from(clientIntakes)).length)
    await db.insert(clientIntakes).values(
      clients.map((client) => ({
        id: `intake-${client.id}`,
        clientId: `seed-user-${client.id}`,
        phq9Score: client.phq9Score,
        phq9Severity: client.severity.replace('_', '-'),
        phq9Crisis: false,
        gad7Score: 10,
        intakeText: 'Muốn cải thiện sức khỏe tinh thần và thói quen hằng ngày.',
        broadGoal: 'Tăng khả năng tự quản lý cảm xúc.',
        operationalGoals: json(['Ngủ đều', 'Giảm né tránh']),
        lifestyle: json({ sleep: '6-7h' }),
        suitability: json({ telehealth: true }),
        ageGroup: 'adult',
        completedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  if (!(await db.select({ id: safetyPlans.id }).from(safetyPlans)).length)
    await db.insert(safetyPlans).values(
      clients.slice(0, 2).map((client) => ({
        id: `safety-${client.id}`,
        clientId: `seed-user-${client.id}`,
        warningSigns: json(['Mất ngủ', 'Cô lập']),
        internalCoping: json(['Thở chậm', 'Đi bộ']),
        socialDistractions: json(['Gọi bạn thân']),
        supportContacts: json(['Gia đình']),
        professionalContacts: json(['Bác sĩ điều trị']),
        reasonsToLive: json(['Gia đình', 'Mục tiêu cá nhân']),
        completionPercent: 85,
        isActive: true,
        createdBy: resolveCounselorId(client.assignedCounselorId, counselors),
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    );
  if (!(await db.select({ id: suicideRiskAssessments.id }).from(suicideRiskAssessments)).length)
    await db.insert(suicideRiskAssessments).values([
      {
        id: 'risk-c-001',
        clientId: 'seed-user-c-001',
        ideation: false,
        reasonsForLiving: true,
        intent: false,
        plan: false,
        hopelessness: false,
        riskLevel: 'low',
        assessedBy: 'seed-t-001',
        assessedAt: timestamp,
        notes: 'Không ghi nhận nguy cơ cấp tính.',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  if (!(await db.select({ id: maintenancePlans.id }).from(maintenancePlans)).length)
    await db.insert(maintenancePlans).values([
      {
        id: 'maintenance-c-001',
        clientId: 'seed-user-c-001',
        relapsePrevention: json(['Nhận diện dấu hiệu sớm']),
        followUpIntervals: json(['7 ngày', '30 ngày']),
        selfManagement: json(['Mood log', 'Thở chậm']),
        endDate: '2027-03-01',
        totalActiveSessions: 2,
        createdBy: 'seed-t-001',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  if (!(await db.select({ id: recurringRules.id }).from(recurringRules)).length)
    await db.insert(recurringRules).values([
      {
        id: 'recurring-weekly-001',
        frequency: 'weekly',
        interval: 1,
        byDay: json(['MO']),
        timeOfDay: '19:00',
        startDate: '2026-10-01',
        endDate: '2026-12-31',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  if (!(await db.select({ id: sessionReviews.id }).from(sessionReviews)).length)
    await db.insert(sessionReviews).values([
      {
        id: 'review-c-001-1',
        clientId: 'seed-user-c-001',
        curriculumId,
        sessionNumber: 1,
        card: JSON.stringify({ due: '2026-10-10', reps: 2 }),
        dueAt: '2026-10-10T08:00:00.000Z',
        lastReviewAt: '2026-10-03T08:00:00.000Z',
        reps: 2,
        lapses: 0,
        lastGrade: 'good',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]);
  return {
    users: missingUsers.length,
    clientProfiles: clientRows.length,
    therapySessions: sessions.length,
    moods: moods.length,
    phq9Assessments: clients.length,
    quizzes: quizFixture.quizzes.length,
    exercises: clients.length * 3,
    chatThreads: 4,
    notificationPreferences: allUsers.length,
  };
}

export function hasSeedFixtures(): boolean {
  return existsSync(resolve(FIXTURES, 'clients.json'));
}
