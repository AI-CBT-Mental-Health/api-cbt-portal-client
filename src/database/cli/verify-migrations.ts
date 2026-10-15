import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
// Khi build, data-source.ts va migrations/ nam o src/.
// Tu dist/database/cli/ can len 3 cap de vao src/database/.
const migrationCandidates = [
  join(here, '..', '..', '..', 'src', 'database', 'migrations'),
  join(here, '..', '..', 'src', 'database', 'migrations'),
  join(here, '..', 'migrations'),
];
const migrationsDir =
  migrationCandidates.find((p) => existsSync(p)) ?? migrationCandidates[0]!;

const candidates = [
  join(here, '..', '..', '..', 'src', 'database', 'data-source.ts'),
  join(here, '..', '..', 'src', 'database', 'data-source.ts'),
  join(here, '..', 'data-source.ts'),
];
const dataSourcePath =
  candidates.find((p) => existsSync(p)) ?? candidates[0]!;

/**
 * Quét tất cả file `<timestamp>-<Name>.ts` trong folder migrations/ và extract
 * `export class <Name>` từ mỗi file. Bỏ qua file bắt đầu bằng `.` hoặc `_`.
 *
 * Trả về Map<fileName, className> — chỉ lấy class đầu tiên export ra (mỗi file
 * migration chỉ có 1 class, theo convention).
 */
function scanMigrationFiles(): Map<string, string> {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.ts') && !f.startsWith('.') && !f.startsWith('_'))
    .sort();

  const result = new Map<string, string>();
  for (const file of files) {
    const src = readFileSync(join(migrationsDir, file), 'utf8');
    const m = src.match(/export\s+class\s+(\w+)\s+implements\s+MigrationInterface/);
    if (!m) {
      if (/^\d+-/.test(file)) {
        console.warn(`[warn] ${file}: không tìm thấy "export class X implements MigrationInterface" — bỏ qua.`);
      }
      continue;
    }
    result.set(file, m[1]!);
  }
  return result;
}

/**
 * Đọc data-source.ts và extract:
 *  1. Tên class đã import (sau `import { ... } from './migrations/...js'`).
 *  2. Tên class nằm trong `mảng `migrations: [...]``.
 *  3. Map alias → tên class gốc (resolve từ import statement).
 *
 * Lưu ý: data-source.ts dùng alias ở IMPORT (không phải ở mảng). Ví dụ:
 *   `import { CreateChatTables1750000000000 as CreateChatTables } from ...`
 *   → scope file này, biến `CreateChatTables` reference tới class gốc
 *   `CreateChatTables1750000000000`. Trong mảng chỉ xuất hiện
 *   `CreateChatTables` (alias). TypeORM runtime thấy class qua alias → OK.
 *
 * Check sau cần resolve: "class gốc `Foo` đã nằm trong mảng chưa?" → tìm
 * alias của `Foo` trong mảng (qua aliasMap). Ngược lại: "alias `Bar` ở trong
 * mảng reference tới class gốc nào?" → query ngược aliasMap.
 */
function scanDataSource(): {
  imported: Set<string>;
  registered: Set<string>;
  /** alias trong scope file → tên class gốc (từ import `Foo as Bar`). */
  aliasMap: Map<string, string>;
} {
  const src = readFileSync(dataSourcePath, 'utf8');

  const imported = new Set<string>();
  const aliasMap = new Map<string, string>();
  for (const m of src.matchAll(
    /import\s*\{\s*([^}]+?)\s*\}\s*from\s*['"]\.\.?\/migrations\/[^'"]+['"]/g,
  )) {
    for (const n of m[1]!.split(',').map((s) => s.trim())) {
      const asMatch = n.match(/(\w+)\s+as\s+(\w+)/);
      if (asMatch) {
        imported.add(asMatch[1]!);
        imported.add(asMatch[2]!);
        // `Original as Alias` → alias reference về Original
        aliasMap.set(asMatch[2]!, asMatch[1]!);
      } else {
        imported.add(n);
      }
    }
  }

  // Mảng `migrations: [...]` chỉ chứa tên class (alias hoặc gốc), không có
  // chuỗi hay nested array → match đến `]` đầu tiên sau `[` là đủ.
  const arrayMatch = src.match(/migrations:\s*\[([\s\S]*?)\]/);
  if (!arrayMatch) {
    throw new Error(`Không tìm thấy "migrations: [...]" trong ${basename(dataSourcePath)}`);
  }
  const registered = new Set<string>();
  for (const item of arrayMatch[1]!.split(',')) {
    const name = item.trim();
    if (!name || name.startsWith('//') || name.startsWith('/*')) continue;
    if (name.startsWith("'") || name.startsWith('"')) continue;
    registered.add(name);
  }

  return { imported, registered, aliasMap };
}

export interface MismatchReport {
  ok: boolean;
  fileCount: number;
  importedCount: number;
  registeredCount: number;
  problems: string[];
}

/**
 * Đối chiếu file migration với khai báo trong data-source.ts.
 * Trả về danh sách vấn đề — caller quyết định in/log/exit.
 */
export function checkMigrationsRegistered(): MismatchReport {
  const files = scanMigrationFiles();
  const { imported, registered, aliasMap } = scanDataSource();
  const problems: string[] = [];

  for (const [file, className] of files) {
    if (!imported.has(className)) {
      problems.push(
        `[CHƯA IMPORT] ${file}\n` +
          `  class "${className}" không có trong import statements của data-source.ts\n` +
          `  → thêm: import { ${className} } from './migrations/${file.replace('.ts', '.js')}'`,
      );
      continue;
    }
    // Check đã có trong mảng chưa: chấp nhận cả tên gốc lẫn alias (qua aliasMap).
    // Nếu `className` không có alias, chỉ check chính nó.
    // Nếu `className` có alias (vd class gốc `CreateChatTables1750000000000`
    // được import `as CreateChatTables`), thì entry trong mảng phải là alias.
    const alias = Array.from(aliasMap.entries()).find(([, original]) => original === className)?.[0];
    const candidates = alias ? [className, alias] : [className];
    const inArray = candidates.some((c) => registered.has(c));
    if (!inArray) {
      problems.push(
        `[CHƯA ĐĂNG KÝ] ${className}\n` +
          `  Đã import trong data-source.ts nhưng KHÔNG có trong mảng "migrations: [...]"\n` +
          `  → thêm "${className}" (hoặc alias "${alias ?? '(không có)'}") vào mảng migrations`,
      );
    }
  }

  // Check ngược: tên trong imported có reference tới file migration nào không?
  // Resolve alias về tên gốc trước khi so sánh.
  for (const name of imported) {
    const original = aliasMap.get(name) ?? name;
    const hasFile = Array.from(files.values()).includes(original);
    if (!hasFile) {
      problems.push(
        `[IMPORT MẤT] ${name}\n` +
          `  Được import trong data-source.ts nhưng không tìm thấy file migration nào export class này\n` +
          `  → kiểm tra typo tên class hoặc file đã bị xoá?`,
      );
    }
  }

  return {
    ok: problems.length === 0,
    fileCount: files.size,
    importedCount: imported.size,
    registeredCount: registered.size,
    problems,
  };
}
