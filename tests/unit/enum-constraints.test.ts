/**
 * Enum phải khớp giữa code và ràng buộc DB.
 *
 * ## Vì sao test này tồn tại
 *
 * Ba lỗi liên quan đã từng song song trong repo:
 *   - `dashboard.routes.ts` so sánh với `'in-progress'` trong khi DB/feature
 *     dùng `'in_progress'` → biểu đồ hiển thị 0, không báo lỗi nào.
 *   - `QuizAssignment` + `CK_qa_status` dùng underscore, nhưng Zod
 *     `listQuizSchema` lại chấp nhận `'in-progress'` → filter rỗng.
 *   - `ProblemSolvingRecord` dùng `'in-progress'` cho riêng nó, tách khỏi hệ
 *     enum chung của phần còn lại.
 *
 * TS không bắt lỗi ở case 1 và 2: so sánh chuỗi với chuỗi luôn hợp lệ, và Zod
 * enum sai vẫn serialize được. Test này là hàng rào với type erasure.
 *
 * ## Thay đổi ở Pha 5 (gỡ TypeORM)
 *
 * Bản cũ đọc union type từ source file entity (`@Column({...}) role!: 'a' |
 * 'b'`) và đối chiếu với `getMetadataArgsStorage()` của TypeORM.
 *
 * Nay đọc trực tiếp từ **schema Drizzle** (`src/database/drizzle/tables/*.ts`)
 * — cùng nguồn mà runtime dùng — nên:
 *   - không còn phụ thuộc `typeorm` (điều kiện để gỡ dep)
 *   - test bảo vệ đúng thứ runtime thực sự dùng
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/mssql-core';
import { ENUM_CHECKS, type EnumCheck } from '../../src/database/enum-registry.js';
import { schema } from '../../src/database/drizzle/index.js';

/**
 * Registry CHECK constraint là source-of-truth duy nhất.
 *
 * Registry được dùng chung cho: apply constraint vào DB, tầng Drizzle
 * (`drizzle/enum-checks.ts`) và test này. Nhờ vậy chỉ có 1 nơi khai báo tập
 * giá trị — không thể lệch mà không bị test bắt.
 */
function buildChecksByTable(): Map<string, Map<string, EnumCheck>> {
  const byTable = new Map<string, Map<string, EnumCheck>>();
  for (const check of ENUM_CHECKS) {
    const cols = byTable.get(check.table) ?? new Map<string, EnumCheck>();
    cols.set(check.column, check);
    byTable.set(check.table, cols);
  }
  return byTable;
}

const checksByTable = buildChecksByTable();

/**
 * Bảng trong registry (snake_case) → key trong `schema` (camelCase).
 */
function toCamelTableName(table: string): string {
  return table.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/** File nguồn chứa bảng — dùng để quét literal trong code. */
const TABLE_SOURCE_FILES: Record<string, string> = {
  users: 'identity.ts',
  clientProfiles: 'identity.ts',
  articles: 'content.ts',
  faq: 'content.ts',
  howItWorks: 'content.ts',
  partners: 'content.ts',
  testimonials: 'content.ts',
  platformStats: 'content.ts',
  crisisResources: 'operations.ts',
  quizzes: 'quizzes.ts',
  quizQuestions: 'quizzes.ts',
  quizAssignments: 'quizzes.ts',
  abcRecords: 'clinical.ts',
  thoughtRecords: 'clinical.ts',
  problemLists: 'clinical.ts',
  problemSolvingRecords: 'clinical.ts',
  moodLogs: 'clinical.ts',
  behavioralActivations: 'clinical.ts',
  exposureHierarchies: 'clinical.ts',
  relaxationPracticeLogs: 'clinical.ts',
  therapySessions: 'treatment.ts',
  recurringRules: 'treatment.ts',
  treatmentCurricula: 'treatment.ts',
  enrollments: 'treatment.ts',
  sessionReviews: 'treatment.ts',
  exercises: 'exercises.ts',
  handoutSubmissions: 'handouts.ts',
  alerts: 'alerts.ts',
  intakeVersions: 'assessments.ts',
  recommendationRuns: 'assessments.ts',
  recommendationChoices: 'assessments.ts',
  suicideRiskAssessments: 'assessments.ts',
  safetyPlans: 'assessments.ts',
};

describe('enum khop giua schema Drizzle va registry', () => {
  it('tim thay cot co CHECK constraint de so sanh', () => {
    // Nếu parse hoặc đọc metadata thất bại, test phải fail ngay thay vì
    // im lặng bỏ qua.
    const mapped = ENUM_CHECKS.filter((c) => TABLE_SOURCE_FILES[toCamelTableName(c.table)]);
    expect(mapped.length).toBeGreaterThanOrEqual(10);
  });

  it('moi bang trong schema deu co CHECK constraint khai bao', () => {
    // CHECK constraint phải nằm trong schema Drizzle — nếu ai đó xoá khỏi
    // `tables/*.ts` thì `drizzle-kit generate` sẽ sinh migration DROP
    // constraint, làm DB mất ràng buộc.
    const missing: string[] = [];
    for (const check of ENUM_CHECKS) {
      const camel = toCamelTableName(check.table);
      const table = schema[camel as keyof typeof schema];
      if (!table) {
        missing.push(`${check.table}: không có trong schema Drizzle`);
        continue;
      }
      const config = getTableConfig(table);
      const names = config.checks.map((c) => c.name);
      if (!names.includes(check.constraint)) {
        missing.push(`${check.table}: thiếu ${check.constraint} trong schema Drizzle`);
      }
    }
    expect(missing, missing.join('\n')).toEqual([]);
  });

  it('moi cot enum co tap gia tri khong rong', () => {
    for (const check of ENUM_CHECKS) {
      expect(check.values.length, `${check.constraint} rỗng`).toBeGreaterThan(0);
    }
  });

  it('tap gia tri cua moi cot enum la duy nhat', () => {
    // Trùng lặp trong tập giá trị = cấu hình sai, và sinh SQL CHECK thừa.
    for (const check of ENUM_CHECKS) {
      const unique = new Set(check.values);
      expect(unique.size, `${check.constraint} có giá trị trùng`).toBe(check.values.length);
    }
  });
});

describe('route dung dung tap gia tri DB', () => {
  /** Chuỗi so sánh với giá trị enum, theo bảng. */
  // Sau khi tách service (Pha 3), logic so sánh enum nằm trong
  // `*Service.ts` chứ không còn nằm trong route. Phải cập nhật cả hai.
  const LITERALS = [
    { file: 'src/modules/dashboard/application/DashboardService.ts', value: 'in_progress' },
    { file: 'src/modules/quiz/presentation/quiz.routes.ts', value: 'in_progress' },
  ];

  /** Tập giá trị hợp lệ của `quiz_assignments.status` từ registry. */
  const quizStatuses = checksByTable.get('quiz_assignments')?.get('status')?.values;

  it('doc duoc tap gia tri quiz_assignments.status tu registry', () => {
    expect(quizStatuses && [...quizStatuses].sort()).toEqual([
      'assigned',
      'completed',
      'in_progress',
    ]);
  });

  it('route khong so sanh voi gia tri dang co dau gach', () => {
    const problems: string[] = [];

    for (const { file, value } of LITERALS) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      // Giá trị sai có dấu gạch: `'in-progress'`, `` `in-progress` ``.
      for (const hyphen of source.matchAll(/'([a-z_]*-[a-z_-]*)'/g)) {
        if (!hyphen[1]) continue;
        const normalized = hyphen[1].replace(/-/g, '_');
        // Chỉ báo giá trị trùng tên với enum đang có — `no-show` là trường hợp
        // hợp lệ của `therapy_sessions`, không phải lỗi.
        if (quizStatuses?.includes(normalized)) {
          problems.push(
            `${file}: so sanh voi "${hyphen[1]}" trong khi DB luu "${normalized}" ` +
              `— so sanh nay luon false, ket qua la rong/0`,
          );
        }
      }
      // Zod enum sai cũng bị bỏ qua: enum chạy runtime, không lỗi type.
      if (value && !source.includes(`'${value}'`)) {
        problems.push(`${file}: khong thay gia tri "${value}" — enum Zod co the da lech`);
      }
    }

    expect(problems, problems.join('\n')).toEqual([]);
  });
});

describe('schema Drizzle dung tap gia tri cua CHECK constraint', () => {
  /**
   * CHECK constraint trong `tables/*.ts` viết tay dạng:
   * ```ts
   * check("CK_qa_status", sql`([status]='completed' OR [status]='in_progress' ...)`)
   * ```
   * Nếu ai đó thêm 1 giá trị vào registry nhưng quên sửa biểu thức CHECK
   * trong schema (hoặc ngược lại), DB và registry sẽ lệch nhau.
   *
   * Test này đối chiếu 2 nguồn: registry (source-of-truth) và biểu thức
   * CHECK trong schema Drizzle.
   */
  it('biểu thức CHECK trong schema chứa đúng tập giá trị của registry', () => {
    const problems: string[] = [];

    // Cache nội dung file nguồn — mỗi file chỉ đọc 1 lần.
    const fileCache = new Map<string, string>();
    const readSource = (file: string): string => {
      const cached = fileCache.get(file);
      if (cached !== undefined) return cached;
      const path = join(process.cwd(), 'src', 'database', 'drizzle', 'tables', file);
      const content = readFileSync(path, 'utf8');
      fileCache.set(file, content);
      return content;
    };

    for (const check of ENUM_CHECKS) {
      const camel = toCamelTableName(check.table);
      const file = TABLE_SOURCE_FILES[camel];
      if (!file) continue;

      // Tìm đúng biểu thức `check("CK_xxx", sql`...`)` trong file nguồn.
      // Dùng non-greedy match tới dấu backtick kết thúc — CHECK không
      // chứa backtick bên trong nên cách này an toàn.
      // Backtick phải escape trong template literal của TS.
      const pattern = new RegExp(
        'check\\(\\s*["\']' + check.constraint + '["\'],\\s*sql`([\\s\\S]*?)`',
      );
      const match = pattern.exec(readSource(file));
      if (!match?.[1]) {
        problems.push(`${check.constraint}: không tìm thấy biểu thức check() trong ${file}`);
        continue;
      }

      // Regex chấp nhận cả chữ hoa và số ở đầu: `CK_psr_step` dùng
      // `('S','O','L','V','E','D')`, `CK_tr_kind` dùng `('3col','7col')`.
      const found = new Set(
        [...match[1].matchAll(/'([a-zA-Z0-9][a-zA-Z0-9_-]*)'/g)]
          .map((m) => m[1])
          .filter((v): v is string => v !== undefined),
      );

      for (const value of check.values) {
        if (!found.has(value)) {
          problems.push(
            `${check.constraint}: registry cho phep "${value}" nhung schema Drizzle ` +
              `khong chua gia tri nay`,
          );
        }
      }
    }

    expect(problems, problems.join('\n')).toEqual([]);
  });
});
