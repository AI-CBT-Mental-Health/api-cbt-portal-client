/**
 * Bảng dịch `courseId` — slug ngắn của FE ↔ id curriculum đầy đủ trong DB.
 *
 * ## Vì sao cần
 *
 * `quiz-assignments.json` của FE lưu slug ngắn làm `courseId`
 * (`depression-cbt`) trong khi curriculum trong DB dùng id đầy đủ
 * (`curriculum-depression-001`). Seed giữ nguyên giá trị trong cột nên hai
 * hệ id vẫn còn lẫn lộn trong DB.
 *
 * Module `therapy-sessions` có helper `resolveCourseId` để dịch 1 chiều;
 * module này dịch **2 chiều**: khi **gán bài** (slug → id đầy đủ, để DB
 * nhất quán) và khi **trả về** (id đầy đủ → slug, để FE nhận đúng giá trị
 * nó đang lưu).
 *
 * Tách ra file riêng vì cả `QuizService` lẫn `quiz.routes.ts` đều cần —
 * tránh import vòng giữa service và route.
 */
export const FE_COURSE_ID_ALIASES: Record<string, string> = {
  'depression-cbt': 'curriculum-depression-001',
  'anxiety-cbt': 'curriculum-anxiety-001',
  'ptsd-cbt': 'curriculum-panic-ptsd-001',
};
