/**
 * Bar index cho tat ca entity.
 * Import tu day de tranh vong import va giu danh sach khai bao duy nhat.
 */

// Identity & Access
export { AppBaseEntity } from './AppBaseEntity.js';
export { User } from './User.js';
export { RefreshToken } from './RefreshToken.js';
export { CounselorProfile } from './CounselorProfile.js';
export { ClientProfile } from './ClientProfile.js';
export { SupervisorProfile } from './SupervisorProfile.js';
export { SupervisorCounselor } from './SupervisorCounselor.js';
export { AdminProfile } from './AdminProfile.js';
export { CounselorApproval } from './CounselorApproval.js';

// Clinical — assessment
export { Phq9Assessment } from './Phq9Assessment.js';
export { Phq9Response } from './Phq9Response.js';
export { Gad7Assessment } from './Gad7Assessment.js';
export { Gad7Response } from './Gad7Response.js';
export { SuicideRiskAssessment } from './SuicideRiskAssessment.js';
export { SafetyPlanEntity } from './SafetyPlanEntity.js';

// Clinical — worksheets & records
export { ThoughtRecord } from './ThoughtRecord.js';
export { AbcRecord } from './AbcRecord.js';
export { BehavioralActivation } from './BehavioralActivation.js';
export { MoodLog } from './MoodLog.js';
export { ProblemSolvingRecord } from './ProblemSolvingRecord.js';
export { ExposureHierarchy } from './ExposureHierarchy.js';
export { RelaxationPracticeLog } from './RelaxationPracticeLog.js';
export { MaintenancePlan } from './MaintenancePlan.js';
export { CaseConceptualization } from './CaseConceptualization.js';
export { ProblemListItem } from './ProblemListItem.js';

// Treatment
export { TreatmentCurriculum } from './TreatmentCurriculum.js';
export { CurriculumSession } from './CurriculumSession.js';
export { CurriculumTemplate } from './CurriculumTemplate.js';
export { Enrollment } from './Enrollment.js';
export { TherapySession } from './TherapySession.js';
export { RecurringRule } from './RecurringRule.js';

// Content & Ops
export { HandoutDefinition } from './HandoutDefinition.js';
export { HandoutSubmission } from './HandoutSubmission.js';
export { Exercise } from './Exercise.js';
export { Quiz } from './Quiz.js';
export { QuizQuestion } from './QuizQuestion.js';
export { QuizAssignment } from './QuizAssignment.js';
export { QuizAttempt } from './QuizAttempt.js';
export { Article } from './Article.js';
export { CrisisResource } from './CrisisResource.js';
export { Alert } from './Alert.js';
export { Course } from './Course.js';
export { PlatformStat } from './PlatformStat.js';
export { Testimonial } from './Testimonial.js';
export { Faq } from './Faq.js';
export { Partner } from './Partner.js';
export { HowItWorksStep } from './HowItWorksStep.js';

// Audit
export { AuditLog } from './AuditLog.js';
export { ConnectionRequest } from './ConnectionRequest.js';
// Chat (Phase 7)
export { ChatThread } from './ChatThread.js';
export { ChatMessage } from './ChatMessage.js';
// E2E encryption (Phase 8)
export { CounselorKey } from './CounselorKey.js';
// Chat system events (Phase 10 fix Bug 2 — persist)
export { ChatSystemEvent } from './ChatSystemEvent.js';
// Notifications (Phase 9)
export { NotificationPreference } from './NotificationPreference.js';
export { NotificationLog } from './NotificationLog.js';
// Retention (Phase 10)
export { DataRetentionPolicy } from './DataRetentionPolicy.js';
export { DeletionRequest } from './DeletionRequest.js';

import { User } from './User.js';
import { RefreshToken } from './RefreshToken.js';
import { CounselorProfile } from './CounselorProfile.js';
import { ClientProfile } from './ClientProfile.js';
import { SupervisorProfile } from './SupervisorProfile.js';
import { SupervisorCounselor } from './SupervisorCounselor.js';
import { AdminProfile } from './AdminProfile.js';
import { CounselorApproval } from './CounselorApproval.js';
import { Phq9Assessment } from './Phq9Assessment.js';
import { Phq9Response } from './Phq9Response.js';
import { Gad7Assessment } from './Gad7Assessment.js';
import { Gad7Response } from './Gad7Response.js';
import { SuicideRiskAssessment } from './SuicideRiskAssessment.js';
import { SafetyPlanEntity } from './SafetyPlanEntity.js';
import { ThoughtRecord } from './ThoughtRecord.js';
import { AbcRecord } from './AbcRecord.js';
import { BehavioralActivation } from './BehavioralActivation.js';
import { MoodLog } from './MoodLog.js';
import { ProblemSolvingRecord } from './ProblemSolvingRecord.js';
import { ExposureHierarchy } from './ExposureHierarchy.js';
import { RelaxationPracticeLog } from './RelaxationPracticeLog.js';
import { MaintenancePlan } from './MaintenancePlan.js';
import { CaseConceptualization } from './CaseConceptualization.js';
import { ProblemListItem } from './ProblemListItem.js';
import { TreatmentCurriculum } from './TreatmentCurriculum.js';
import { CurriculumSession } from './CurriculumSession.js';
import { CurriculumTemplate } from './CurriculumTemplate.js';
import { Enrollment } from './Enrollment.js';
import { TherapySession } from './TherapySession.js';
import { RecurringRule } from './RecurringRule.js';
import { HandoutDefinition } from './HandoutDefinition.js';
import { HandoutSubmission } from './HandoutSubmission.js';
import { Exercise } from './Exercise.js';
import { Quiz } from './Quiz.js';
import { QuizQuestion } from './QuizQuestion.js';
import { QuizAssignment } from './QuizAssignment.js';
import { QuizAttempt } from './QuizAttempt.js';
import { Article } from './Article.js';
import { CrisisResource } from './CrisisResource.js';
import { Alert } from './Alert.js';
import { Course } from './Course.js';
import { PlatformStat } from './PlatformStat.js';
import { Testimonial } from './Testimonial.js';
import { Faq } from './Faq.js';
import { Partner } from './Partner.js';
import { HowItWorksStep } from './HowItWorksStep.js';
import { AuditLog } from './AuditLog.js';
import { ConnectionRequest } from './ConnectionRequest.js';
import { ChatThread } from './ChatThread.js';
import { ChatMessage } from './ChatMessage.js';
import { CounselorKey } from './CounselorKey.js';
import { ChatSystemEvent } from './ChatSystemEvent.js';
import { NotificationPreference } from './NotificationPreference.js';
import { NotificationLog } from './NotificationLog.js';
import { DataRetentionPolicy } from './DataRetentionPolicy.js';
import { DeletionRequest } from './DeletionRequest.js';
import { AppBaseEntity } from './AppBaseEntity.js';

/** Danh sach entity cho DataSource. Thu tu khong quan trong. */
export const ENTITIES = [
  AppBaseEntity,

  // Identity & Access
  User,
  RefreshToken,
  CounselorProfile,
  ClientProfile,
  SupervisorProfile,
  SupervisorCounselor,
  AdminProfile,
  CounselorApproval,

  // Clinical — assessment
  Phq9Assessment,
  Phq9Response,
  Gad7Assessment,
  Gad7Response,
  SuicideRiskAssessment,
  SafetyPlanEntity,

  // Clinical — worksheets & records
  ThoughtRecord,
  AbcRecord,
  BehavioralActivation,
  MoodLog,
  ProblemSolvingRecord,
  ExposureHierarchy,
  RelaxationPracticeLog,
  MaintenancePlan,
  CaseConceptualization,
  ProblemListItem,

  // Treatment
  TreatmentCurriculum,
  CurriculumSession,
  CurriculumTemplate,
  Enrollment,
  TherapySession,
  RecurringRule,

  // Content & Ops
  HandoutDefinition,
  HandoutSubmission,
  Exercise,
  Quiz,
  QuizQuestion,
  QuizAssignment,
  QuizAttempt,
  Article,
  CrisisResource,
  Alert,
  Course,
  PlatformStat,
  Testimonial,
  Faq,
  Partner,
  HowItWorksStep,

  // Audit
  AuditLog,

  // Workflow
  ConnectionRequest,

  // Chat (Phase 7)
  ChatThread,
  ChatMessage,
  // E2E encryption (Phase 8)
  CounselorKey,
  // Chat system events (Phase 10 fix Bug 2 — persist)
  ChatSystemEvent,
  // Notifications (Phase 9)
  NotificationPreference,
  NotificationLog,
  // Retention (Phase 10)
  DataRetentionPolicy,
  DeletionRequest,
] as const;
