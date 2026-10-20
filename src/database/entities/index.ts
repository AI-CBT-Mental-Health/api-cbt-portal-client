/**
 * Bar index cho tat ca entity.
 * Import tu day de tranh vong import va giu danh sach khai bao duy nhat.
 */

// Identity & Access
import { AppBaseEntity } from './AppBaseEntity.js';
import { User } from './User.js';
import { RefreshToken } from './RefreshToken.js';
import { CounselorProfile } from './CounselorProfile.js';
import { ClientProfile } from './ClientProfile.js';
import { SupervisorProfile } from './SupervisorProfile.js';
import { SupervisorCounselor } from './SupervisorCounselor.js';
import { AdminProfile } from './AdminProfile.js';
import { CounselorApproval } from './CounselorApproval.js';

// Clinical — assessment
import { Phq9Assessment } from './Phq9Assessment.js';
import { Phq9Response } from './Phq9Response.js';
import { Gad7Assessment } from './Gad7Assessment.js';
import { Gad7Response } from './Gad7Response.js';
import { SuicideRiskAssessment } from './SuicideRiskAssessment.js';
import { SafetyPlanEntity } from './SafetyPlanEntity.js';

// Clinical — worksheets & records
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

// Treatment
import { TreatmentCurriculum } from './TreatmentCurriculum.js';
import { CurriculumSession } from './CurriculumSession.js';
import { CurriculumTemplate } from './CurriculumTemplate.js';
import { Enrollment } from './Enrollment.js';
import { TherapySession } from './TherapySession.js';
import { RecurringRule } from './RecurringRule.js';

// Content & Ops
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
import { HomeVideo } from './HomeVideo.js';

// Audit
import { AuditLog } from './AuditLog.js';
import { ConnectionRequest } from './ConnectionRequest.js';
// Chat (Phase 7)
import { ChatThread } from './ChatThread.js';
import { ChatMessage } from './ChatMessage.js';
// E2E encryption (Phase 8)
import { CounselorKey } from './CounselorKey.js';
// Chat system events (Phase 10 fix Bug 2 — persist)
import { ChatSystemEvent } from './ChatSystemEvent.js';
// Notifications (Phase 9)
import { NotificationPreference } from './NotificationPreference.js';
import { NotificationLog } from './NotificationLog.js';
// Retention (Phase 10)
import { DataRetentionPolicy } from './DataRetentionPolicy.js';
import { DeletionRequest } from './DeletionRequest.js';

// Rate-limit runtime config (admin toggle)
import { RateLimitSetting } from './RateLimitSetting.js';

export {
  AppBaseEntity, User, RefreshToken, CounselorProfile, ClientProfile,
  SupervisorProfile, SupervisorCounselor, AdminProfile, CounselorApproval,
  Phq9Assessment, Phq9Response, Gad7Assessment, Gad7Response,
  SuicideRiskAssessment, SafetyPlanEntity,
  ThoughtRecord, AbcRecord, BehavioralActivation, MoodLog,
  ProblemSolvingRecord, ExposureHierarchy, RelaxationPracticeLog,
  MaintenancePlan, CaseConceptualization, ProblemListItem,
  TreatmentCurriculum, CurriculumSession, CurriculumTemplate,
  Enrollment, TherapySession, RecurringRule,
  HandoutDefinition, HandoutSubmission, Exercise, Quiz, QuizQuestion,
  QuizAssignment, QuizAttempt, Article, CrisisResource, Alert, Course,
  PlatformStat, Testimonial, Faq, Partner, HowItWorksStep, HomeVideo,
  AuditLog, ConnectionRequest, ChatThread, ChatMessage, CounselorKey,
  ChatSystemEvent, NotificationPreference, NotificationLog,
  DataRetentionPolicy, DeletionRequest,
  RateLimitSetting,
};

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
  HomeVideo,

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

  // Rate-limit runtime config (admin toggle)
  RateLimitSetting,
] as const;
