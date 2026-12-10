/**
 * Drizzle relations — `db.query.<table>.findMany({ with: { ... } })`.
 *
 * ## API Drizzle 1.0 RC5
 *
 * Bản rc.5 đổi API relations hoàn toàn so với rc.4:
 *
 * ```ts
 * // rc.4 (KHÔNG dùng nữa)
 * import { relations } from 'drizzle-orm/_relations';
 * export const usersRelations = relations(users, ({ many }) => ({ ... }));
 * drizzle(url, { schema });
 *
 * // rc.5 (dùng cái này)
 * import { defineRelations } from 'drizzle-orm/relations';
 * export const relations = defineRelations(schema, (r) => ({ ... }));
 * drizzle({ connection: url, relations });
 * ```
 *
 * ## Quy tắc `from` / `to`
 *
 * - `from` = cột thuộc bảng **nguồn** (bảng đang khai báo relation).
 * - `to`   = cột thuộc bảng **đích** (bảng được trỏ tới).
 * - `r.one.X(...)` quan hệ nhiều-1, `r.many.X(...)` quan hệ 1-nhiều.
 * - Tên field của relation không được trùng tên cột của bảng nguồn.
 *
 * ## Nguồn gốc
 *
 * Sinh tự động từ FK thật trong DB (`sys.foreign_keys`), đọc từ output của
 * `drizzle-kit pull`. Không có FK nào bị bỏ sót: 50 FK / 58 bảng.
 */
import { defineRelations } from 'drizzle-orm/relations';
import { schema } from './schema.js';

/**
 * Quan hệ giữa các bảng.
 *
 * Mỗi FK trong DB sinh ra 2 relation:
 * - forward ở bảng nguồn (`r.one.<bảng đích>`) — 1 bản ghi nguồn thuộc 1 bản ghi đích.
 * - reverse  ở bảng đích   (`r.many.<bảng nguồn>`) — 1 bản ghi đích có n bản ghi nguồn.
 */
export const relations = defineRelations(schema, (r) => ({
  abcRecords: {
    client: r.one.users({ from: r.abcRecords.clientId, to: r.users.id }),
  },
  adminProfiles: {
    user: r.one.users({ from: r.adminProfiles.userId, to: r.users.id }),
  },
  alerts: {
    client: r.one.users({ from: r.alerts.clientId, to: r.users.id }),
  },
  behavioralActivations: {
    client: r.one.users({ from: r.behavioralActivations.clientId, to: r.users.id }),
  },
  caseConceptualizations: {
    client: r.one.users({ from: r.caseConceptualizations.clientId, to: r.users.id }),
    counselor: r.one.users({ from: r.caseConceptualizations.counselorId, to: r.users.id }),
  },
  chatMessages: {
    sender: r.one.users({ from: r.chatMessages.senderId, to: r.users.id }),
    thread: r.one.chatThreads({ from: r.chatMessages.threadId, to: r.chatThreads.id }),
  },
  chatMessageKeys: {
    message: r.one.chatMessages({ from: r.chatMessageKeys.messageId, to: r.chatMessages.id }),
    recipient: r.one.users({ from: r.chatMessageKeys.recipientUserId, to: r.users.id }),
  },
  chatSystemEvents: {
    thread: r.one.chatThreads({ from: r.chatSystemEvents.threadId, to: r.chatThreads.id }),
  },
  chatThreads: {
    client: r.one.users({ from: r.chatThreads.clientId, to: r.users.id }),
    counselor: r.one.users({ from: r.chatThreads.counselorId, to: r.users.id }),
    chatMessages: r.many.chatMessages({ from: r.chatThreads.id, to: r.chatMessages.threadId }),
    chatSystemEvents: r.many.chatSystemEvents({
      from: r.chatThreads.id,
      to: r.chatSystemEvents.threadId,
    }),
  },
  clientProfiles: {
    assignedCounselor: r.one.users({ from: r.clientProfiles.assignedCounselorId, to: r.users.id }),
    user: r.one.users({ from: r.clientProfiles.userId, to: r.users.id }),
  },
  connectionRequests: {
    client: r.one.users({ from: r.connectionRequests.clientId, to: r.users.id }),
    counselor: r.one.users({ from: r.connectionRequests.counselorId, to: r.users.id }),
  },
  intakeVersions: {
    client: r.one.users({ from: r.intakeVersions.clientId, to: r.users.id }),
    recommendationRuns: r.many.recommendationRuns({
      from: r.intakeVersions.id,
      to: r.recommendationRuns.intakeVersionId,
    }),
    clientIntakes: r.many.clientIntakes({
      from: r.intakeVersions.id,
      to: r.clientIntakes.versionId,
    }),
  },
  recommendationRuns: {
    client: r.one.users({ from: r.recommendationRuns.clientId, to: r.users.id }),
    intakeVersion: r.one.intakeVersions({
      from: r.recommendationRuns.intakeVersionId,
      to: r.intakeVersions.id,
    }),
    choices: r.many.recommendationChoices({
      from: r.recommendationRuns.id,
      to: r.recommendationChoices.runId,
    }),
  },
  recommendationChoices: {
    run: r.one.recommendationRuns({
      from: r.recommendationChoices.runId,
      to: r.recommendationRuns.id,
    }),
    counselor: r.one.users({ from: r.recommendationChoices.counselorId, to: r.users.id }),
  },
  counselorKeys: {
    counselor: r.one.users({ from: r.counselorKeys.counselorId, to: r.users.id }),
  },
  counselorProfiles: {
    user: r.one.users({ from: r.counselorProfiles.userId, to: r.users.id }),
  },
  userE2eKeys: {
    user: r.one.users({ from: r.userE2eKeys.userId, to: r.users.id }),
  },
  curriculumSessions: {
    curriculum: r.one.treatmentCurricula({
      from: r.curriculumSessions.curriculumId,
      to: r.treatmentCurricula.id,
    }),
  },
  enrollments: {
    client: r.one.users({ from: r.enrollments.clientId, to: r.users.id }),
  },
  exercises: {
    client: r.one.users({ from: r.exercises.clientId, to: r.users.id }),
  },
  exposureHierarchies: {
    client: r.one.users({ from: r.exposureHierarchies.clientId, to: r.users.id }),
  },
  handoutDefinitions: {
    handoutSubmissions: r.many.handoutSubmissions({
      from: r.handoutDefinitions.id,
      to: r.handoutSubmissions.handoutId,
    }),
  },
  handoutSubmissions: {
    client: r.one.users({ from: r.handoutSubmissions.clientId, to: r.users.id }),
    handout: r.one.handoutDefinitions({
      from: r.handoutSubmissions.handoutId,
      to: r.handoutDefinitions.id,
    }),
  },
  maintenancePlans: {
    client: r.one.users({ from: r.maintenancePlans.clientId, to: r.users.id }),
  },
  moodLogs: {
    client: r.one.users({ from: r.moodLogs.clientId, to: r.users.id }),
  },
  notificationPreferences: {
    user: r.one.users({ from: r.notificationPreferences.userId, to: r.users.id }),
  },
  problemLists: {
    client: r.one.users({ from: r.problemLists.clientId, to: r.users.id }),
  },
  problemSolvingRecords: {
    client: r.one.users({ from: r.problemSolvingRecords.clientId, to: r.users.id }),
  },
  quizAssignments: {
    client: r.one.users({ from: r.quizAssignments.clientId, to: r.users.id }),
    quiz: r.one.quizzes({ from: r.quizAssignments.quizId, to: r.quizzes.id }),
    quizAttempts: r.many.quizAttempts({
      from: r.quizAssignments.id,
      to: r.quizAttempts.assignmentId,
    }),
  },
  quizAttempts: {
    assignment: r.one.quizAssignments({
      from: r.quizAttempts.assignmentId,
      to: r.quizAssignments.id,
    }),
  },
  quizQuestions: {
    quiz: r.one.quizzes({ from: r.quizQuestions.quizId, to: r.quizzes.id }),
  },
  quizzes: {
    quizAssignments: r.many.quizAssignments({ from: r.quizzes.id, to: r.quizAssignments.quizId }),
    quizQuestions: r.many.quizQuestions({ from: r.quizzes.id, to: r.quizQuestions.quizId }),
  },
  recurringRules: {
    therapySessions: r.many.therapySessions({
      from: r.recurringRules.id,
      to: r.therapySessions.recurringRuleId,
    }),
  },
  refreshTokens: {
    user: r.one.users({ from: r.refreshTokens.userId, to: r.users.id }),
  },
  relaxationPracticeLogs: {
    client: r.one.users({ from: r.relaxationPracticeLogs.clientId, to: r.users.id }),
  },
  safetyPlans: {
    client: r.one.users({ from: r.safetyPlans.clientId, to: r.users.id }),
  },
  suicideRiskAssessments: {
    assessedBy2: r.one.users({ from: r.suicideRiskAssessments.assessedBy, to: r.users.id }),
    client: r.one.users({ from: r.suicideRiskAssessments.clientId, to: r.users.id }),
  },
  supervisorCounselor: {
    counselor: r.one.users({ from: r.supervisorCounselor.counselorId, to: r.users.id }),
    supervisor: r.one.users({ from: r.supervisorCounselor.supervisorId, to: r.users.id }),
  },
  supervisorProfiles: {
    user: r.one.users({ from: r.supervisorProfiles.userId, to: r.users.id }),
  },
  therapySessions: {
    client: r.one.users({ from: r.therapySessions.clientId, to: r.users.id }),
    counselor: r.one.users({ from: r.therapySessions.counselorId, to: r.users.id }),
    recurringRule: r.one.recurringRules({
      from: r.therapySessions.recurringRuleId,
      to: r.recurringRules.id,
    }),
  },
  thoughtRecords: {
    client: r.one.users({ from: r.thoughtRecords.clientId, to: r.users.id }),
  },
  treatmentCurricula: {
    authorCounselor: r.one.users({ from: r.treatmentCurricula.authorCounselorId, to: r.users.id }),
    curriculumSessions: r.many.curriculumSessions({
      from: r.treatmentCurricula.id,
      to: r.curriculumSessions.curriculumId,
    }),
  },
  users: {
    abcRecords: r.many.abcRecords({ from: r.users.id, to: r.abcRecords.clientId }),
    adminProfiles: r.many.adminProfiles({ from: r.users.id, to: r.adminProfiles.userId }),
    alerts: r.many.alerts({ from: r.users.id, to: r.alerts.clientId }),
    assessedBySuicideRiskAssessments: r.many.suicideRiskAssessments({
      from: r.users.id,
      to: r.suicideRiskAssessments.assessedBy,
    }),
    assignedCounselorClientProfiles: r.many.clientProfiles({
      from: r.users.id,
      to: r.clientProfiles.assignedCounselorId,
    }),
    behavioralActivations: r.many.behavioralActivations({
      from: r.users.id,
      to: r.behavioralActivations.clientId,
    }),
    chatMessages: r.many.chatMessages({ from: r.users.id, to: r.chatMessages.senderId }),
    chatMessageKeys: r.many.chatMessageKeys({
      from: r.users.id,
      to: r.chatMessageKeys.recipientUserId,
    }),
    clientCaseConceptualizations: r.many.caseConceptualizations({
      from: r.users.id,
      to: r.caseConceptualizations.clientId,
    }),
    clientChatThreads: r.many.chatThreads({ from: r.users.id, to: r.chatThreads.clientId }),
    clientConnectionRequests: r.many.connectionRequests({
      from: r.users.id,
      to: r.connectionRequests.clientId,
    }),
    clientSuicideRiskAssessments: r.many.suicideRiskAssessments({
      from: r.users.id,
      to: r.suicideRiskAssessments.clientId,
    }),
    clientTherapySessions: r.many.therapySessions({
      from: r.users.id,
      to: r.therapySessions.clientId,
    }),
    counselorCaseConceptualizations: r.many.caseConceptualizations({
      from: r.users.id,
      to: r.caseConceptualizations.counselorId,
    }),
    counselorChatThreads: r.many.chatThreads({ from: r.users.id, to: r.chatThreads.counselorId }),
    counselorConnectionRequests: r.many.connectionRequests({
      from: r.users.id,
      to: r.connectionRequests.counselorId,
    }),
    counselorKeys: r.many.counselorKeys({ from: r.users.id, to: r.counselorKeys.counselorId }),
    counselorProfiles: r.many.counselorProfiles({
      from: r.users.id,
      to: r.counselorProfiles.userId,
    }),
    counselorSupervisorCounselor: r.many.supervisorCounselor({
      from: r.users.id,
      to: r.supervisorCounselor.counselorId,
    }),
    counselorTherapySessions: r.many.therapySessions({
      from: r.users.id,
      to: r.therapySessions.counselorId,
    }),
    enrollments: r.many.enrollments({ from: r.users.id, to: r.enrollments.clientId }),
    exercises: r.many.exercises({ from: r.users.id, to: r.exercises.clientId }),
    exposureHierarchies: r.many.exposureHierarchies({
      from: r.users.id,
      to: r.exposureHierarchies.clientId,
    }),
    handoutSubmissions: r.many.handoutSubmissions({
      from: r.users.id,
      to: r.handoutSubmissions.clientId,
    }),
    maintenancePlans: r.many.maintenancePlans({
      from: r.users.id,
      to: r.maintenancePlans.clientId,
    }),
    moodLogs: r.many.moodLogs({ from: r.users.id, to: r.moodLogs.clientId }),
    notificationPreferences: r.many.notificationPreferences({
      from: r.users.id,
      to: r.notificationPreferences.userId,
    }),
    problemLists: r.many.problemLists({ from: r.users.id, to: r.problemLists.clientId }),
    problemSolvingRecords: r.many.problemSolvingRecords({
      from: r.users.id,
      to: r.problemSolvingRecords.clientId,
    }),
    quizAssignments: r.many.quizAssignments({ from: r.users.id, to: r.quizAssignments.clientId }),
    refreshTokens: r.many.refreshTokens({ from: r.users.id, to: r.refreshTokens.userId }),
    relaxationPracticeLogs: r.many.relaxationPracticeLogs({
      from: r.users.id,
      to: r.relaxationPracticeLogs.clientId,
    }),
    safetyPlans: r.many.safetyPlans({ from: r.users.id, to: r.safetyPlans.clientId }),
    supervisorProfiles: r.many.supervisorProfiles({
      from: r.users.id,
      to: r.supervisorProfiles.userId,
    }),
    supervisorSupervisorCounselor: r.many.supervisorCounselor({
      from: r.users.id,
      to: r.supervisorCounselor.supervisorId,
    }),
    thoughtRecords: r.many.thoughtRecords({ from: r.users.id, to: r.thoughtRecords.clientId }),
    treatmentCurricula: r.many.treatmentCurricula({
      from: r.users.id,
      to: r.treatmentCurricula.authorCounselorId,
    }),
    userClientProfiles: r.many.clientProfiles({ from: r.users.id, to: r.clientProfiles.userId }),
    userE2eKeys: r.many.userE2eKeys({ from: r.users.id, to: r.userE2eKeys.userId }),
  },
}));

/**
 * Kiểu của relations config — dùng cho generic trong `db.ts`.
 */
export type Relations = typeof relations;
