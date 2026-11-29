/**
 * Toàn bộ schema Drizzle — barrel + schema object.
 *
 * SINH TỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */
import {
  users,
  refreshTokens,
  adminProfiles,
  counselorProfiles,
  supervisorProfiles,
  clientProfiles,
  counselorKeys,
  supervisorCounselor,
  connectionRequests,
} from './tables/identity.js';
import { userE2eKeys } from './tables/crypto.js';
import { sessionRooms, sessionRecordings, sessionCalls } from './tables/sessionRooms.js';
export * from './tables/sessionRooms.js';
export * from './tables/chatVoice.js';
export * from './tables/learning.js';
export * from './tables/ai.js';
import {
  phq9Assessments,
  phq9Responses,
  gad7Assessments,
  gad7Responses,
  suicideRiskAssessments,
  safetyPlans,
  clientIntakes,
} from './tables/assessments.js';
import { quizzes, quizQuestions, quizAssignments, quizAttempts } from './tables/quizzes.js';
import { handoutDefinitions, handoutSubmissions } from './tables/handouts.js';
import {
  treatmentCurricula,
  curriculumSessions,
  sessionReviews,
  enrollments,
  recurringRules,
  therapySessions,
  maintenancePlans,
} from './tables/treatment.js';
import {
  abcRecords,
  thoughtRecords,
  problemLists,
  problemSolvingRecords,
  moodLogs,
  behavioralActivations,
  exposureHierarchies,
  relaxationPracticeLogs,
  caseConceptualizations,
} from './tables/clinical.js';
import { alerts } from './tables/alerts.js';
import { exercises } from './tables/exercises.js';
import { chatThreads, chatMessages, chatMessageKeys, chatSystemEvents } from './tables/chat.js';
import {
  articles,
  faq,
  howItWorks,
  homeVideos,
  partners,
  testimonials,
  platformStats,
} from './tables/content.js';
import { notificationLogs, notificationPreferences } from './tables/notifications.js';
import {
  auditLogs,
  rateLimitSettings,
  dataRetentionPolicies,
  deletionRequests,
  crisisResources,
} from './tables/operations.js';
import {
  archiveChatMessages,
  archiveChatThreads,
  archiveConnectionRequests,
  archiveTherapySessions,
  archiveAuditLogs,
  archiveAlerts,
  archiveNotificationLogs,
  archiveRefreshTokens,
} from './tables/archive.js';

export * from './tables/identity.js';
export * from './tables/crypto.js';
export * from './tables/assessments.js';
export * from './tables/quizzes.js';
export * from './tables/handouts.js';
export * from './tables/treatment.js';
export * from './tables/clinical.js';
export * from './tables/alerts.js';
export * from './tables/exercises.js';
export * from './tables/chat.js';
export * from './tables/content.js';
export * from './tables/notifications.js';
export * from './tables/operations.js';
export * from './tables/archive.js';

/**
 * Schema object dùng cho `defineRelations()` trong `relations.ts`.
 *
 * Drizzle 1.0 RC dùng `defineRelations(schema, cb)` thay cho `{ schema }`
 * của bản rc.4.
 */
export const schema = {
  sessionRooms,
  sessionRecordings,
  sessionCalls,
  users,
  refreshTokens,
  adminProfiles,
  counselorProfiles,
  supervisorProfiles,
  clientProfiles,
  counselorKeys,
  userE2eKeys,
  supervisorCounselor,
  connectionRequests,
  phq9Assessments,
  phq9Responses,
  gad7Assessments,
  gad7Responses,
  suicideRiskAssessments,
  safetyPlans,
  clientIntakes,
  quizzes,
  quizQuestions,
  quizAssignments,
  quizAttempts,
  handoutDefinitions,
  handoutSubmissions,
  treatmentCurricula,
  curriculumSessions,
  sessionReviews,
  enrollments,
  recurringRules,
  therapySessions,
  maintenancePlans,
  abcRecords,
  thoughtRecords,
  problemLists,
  problemSolvingRecords,
  moodLogs,
  behavioralActivations,
  exposureHierarchies,
  relaxationPracticeLogs,
  caseConceptualizations,
  alerts,
  exercises,
  chatThreads,
  chatMessages,
  chatMessageKeys,
  chatSystemEvents,
  articles,
  faq,
  howItWorks,
  homeVideos,
  partners,
  testimonials,
  platformStats,
  notificationLogs,
  notificationPreferences,
  auditLogs,
  rateLimitSettings,
  dataRetentionPolicies,
  deletionRequests,
  crisisResources,
  archiveChatMessages,
  archiveChatThreads,
  archiveConnectionRequests,
  archiveTherapySessions,
  archiveAuditLogs,
  archiveAlerts,
  archiveNotificationLogs,
  archiveRefreshTokens,
} as const;

export type Schema = typeof schema;
