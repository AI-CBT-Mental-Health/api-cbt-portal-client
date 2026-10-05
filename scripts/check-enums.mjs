/**
 * Do khop enum giua mock data (frontend) va CHECK constraint (DB).
 *
 * Muc dich: tim TRUOC moi truong hop CHECK constraint tu cho ep mot tap gia
 * tri ma mock data (hoac chinh frontend) khong dung — thay vi luat tu sua
 * tung loi INSERT mot.
 *
 * Chu ye: moi CHECK constraint chi doi chieu voi mock cua DUNG bang no.
 * Khong ghep theo ten cot — `status` cua `users` va `status` cua `alerts`
 * la hai enum hoan toan khac nhau.
 *
 * Chay: node scripts/check-enums.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FE_DATA = join(process.cwd(), '..', 'cbt-portal-client', 'public', 'data');
const MIGRATION = join(process.cwd(), 'src', 'database', 'migrations', '1700000000000-InitialSchema.ts');

/** `<file>.<container>` -> `<table>`. Chi liet ke container co enum. */
const MOCK_TO_TABLE = {
  'admins.admins': 'users',
  'admins.approvals': 'counselor_approvals',
  'alerts.alerts': 'alerts',
  'clients.clients': 'client_profiles',
  'exercises.exercises': 'exercises',
  'question-bank.questions': 'quiz_questions',
  'quiz-assignments.assignments': 'quiz_assignments',
  'schedule.sessions': 'therapy_sessions',
  'sessions.sessions': 'therapy_sessions',
  'recurring-rules.rules': 'recurring_rules',
  'mood-tracking.logs': 'mood_logs',
  'abc-worksheets.records': 'abc_records',
  'exposure-hierarchies.items': 'exposure_hierarchies',
  'relaxation-practice.logs': 'relaxation_practice_logs',
  'problem-solving.records': 'problem_solving_records',
  'suicide-risk.assessments': 'suicide_risk_assessments',
  'safety-plans.plans': 'safety_plans',
  'problem-lists.items': 'problem_lists',
  'crisis-resources.resources': 'crisis_resources',
  'handouts.submissions': 'handout_submissions',
  'courses.enrollments': 'enrollments',
  'phq9.assessments': 'phq9_assessments',
  'gad7.assessments': 'gad7_assessments',
};

/** Ten field trong mock -> cot DB (mac dinh giong ten). */
const FIELD_TO_COLUMN = {
  taskType: 'task_type',
  situationalType: 'situational_type',
  riskLevel: 'risk_level',
  implementationStatus: 'implementation_status',
  solvedStep: 'solved_step',
};

/**
 * Gia tri mock ma seed co mapper rieng (`run-seeds.ts`).
 * Liet ke o day de `check-enums` KHONG canh bao — script chi can bat cac
 * gia tri CHUA co mapper, nguon loi tiep theo.
 *
 * Map `<table>.<column>` -> Set<gia tri mock hop le>.
 */
const SEED_NORMALIZED = {
  'alerts.status': new Set(['in-review', 'in_review']),
  'client_profiles.severity': new Set(['moderately_severe', 'mod-severe']),
  'exercises.status': new Set(['in-progress', 'not-started', 'not_started', 'new']),
  'therapy_sessions.status': new Set(['in-progress', 'in_progress', 'ongoing', 'canceled', 'no_show', 'absent']),
  'quiz_assignments.status': new Set(['overdue', 'in-progress']),
};

/**
 * Parse `CREATE TABLE` + `CHECK (col IN (...))` tu migration, theo bang.
 *
 * Khong the regex don gian: trong migration, `CREATE TABLE` nam trong template
 * literal va dong bang `` )` `` chu khong phai `);` — regex `CREATE TABLE ...
 * \);` se khong match gi va bao "OK" gia.
 */
function parseChecks() {
  const sql = readFileSync(MIGRATION, 'utf8');
  /** @type {Map<string, Map<string, {constraint: string, column: string, values: Set<string>}>>} */
  const byTable = new Map();

  for (const t of sql.matchAll(/CREATE TABLE\s+(\w+)\s*\(/g)) {
    const table = t[1];
    // Can bang dau ngoac de lay dung phan than CREATE TABLE.
    let depth = 1;
    let i = t.index + t[0].length;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === '(') depth++;
      else if (sql[i] === ')') depth--;
    }
    const body = sql.slice(t.index + t[0].length, i - 1);

    const checks = new Map();
    for (const m of body.matchAll(
      /CONSTRAINT\s+(CK_\w+)\s+CHECK\s*\(([\s\S]*?)\)\s*(?:,|$)/g,
    )) {
      const [, constraint, expr] = m;
      if (!/\bIN\s*\(/.test(expr)) continue;
      // Cot co the co hoac khong co ngoac vuong: `status IN (...)` hay
      // `[status] IN (...)`. Chu hoa bang cach bo ngoac vuong truoc.
      const col = /(?:\[(\w+)\]|(\w+))\s+IN/.exec(expr);
      const column = (col?.[1] ?? col?.[2] ?? '').replace(/\[|\]/g, '');
      if (!column) continue;
      checks.set(column, {
        constraint,
        column,
        values: new Set([...expr.matchAll(/'([^']+)'/g)].map((v) => v[1])),
      });
    }
    if (checks.size > 0) byTable.set(table, checks);
  }

  // Guard: neu parse khong ra gi, bao loi thay vi bao "OK" gia.
  if (byTable.size === 0) {
    console.error(
      `LOI: khong parse duoc bang nao tu ${MIGRATION}. Kieu regex mau doi bang.`,
    );
    process.exit(2);
  }
  return byTable;
}

/** Gom gia tri chuoi theo duong dan `<file>.<container>.<field>`. */
function collectMockValues() {
  const found = new Map();
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, path));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        walk(value, path ? `${path}.${key}` : key);
      }
      return;
    }
    if (typeof node === 'string' && node !== '') {
      if (!found.has(path)) found.set(path, new Set());
      found.get(path).add(node);
    }
  };

  for (const file of readdirSync(FE_DATA).filter((f) => f.endsWith('.json'))) {
    const name = file.replace(/\.json$/, '');
    const json = JSON.parse(readFileSync(join(FE_DATA, file), 'utf8'));
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      for (const [container, rows] of Object.entries(json)) {
        if (Array.isArray(rows)) walk(rows, `${name}.${container}`);
      }
    } else if (Array.isArray(json)) {
      walk(json, name);
    }
  }
  return found;
}

const checksByTable = parseChecks();
const mock = collectMockValues();
const problems = new Map();

for (const [path, actual] of mock) {
  const parts = path.split('.');
  if (parts.length < 3) continue;
  const table = MOCK_TO_TABLE[`${parts[0]}.${parts[1]}`];
  if (!table) continue;
  const field = parts[parts.length - 1];
  const column = FIELD_TO_COLUMN[field] ?? field;
  const check = checksByTable.get(table)?.get(column);
  if (!check) continue;

  for (const value of actual) {
    // Bo qua neu seed co mapper (script chi canh bao gia tri CHUA duoc map).
    const seedKey = `${table}.${column}`;
    if (SEED_NORMALIZED[seedKey]?.has(value)) continue;
    if (check.values.has(value)) continue;
    const key = `${table}.${column}=${value}`;
    if (!problems.has(key)) {
      problems.set(key, {
        table,
        column,
        value,
        constraint: check.constraint,
        allowed: [...check.values].sort(),
        sources: new Set(),
      });
    }
    problems.get(key).sources.add(`${parts[0]}.${parts[1]}.${field}`);
  }
}

if (problems.size === 0) {
  console.log('OK — khong co gia tri mock nao vi pham CHECK constraint.');
  process.exit(0);
}

console.log(`FO ${problems.size} gia tri mock vi pham CHECK constraint:\n`);
for (const p of [...problems.values()].sort(
  (a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column),
)) {
  console.log(`  ${p.table}.${p.column} = "${p.value}"`);
  console.log(`    constraint: ${p.constraint}`);
  console.log(`    DB allows : ${p.allowed.join(', ')}`);
  console.log(`    mock      : ${[...p.sources].join(', ')}\n`);
}
process.exit(1);
