import { describe, expect, it } from 'vitest';
import { getMetadataArgsStorage } from 'typeorm';
import { ENTITIES } from '../../src/database/entities/index.js';
import { camelToSnake, SnakeNamingStrategy } from '../../src/database/naming-strategy.js';

const strategy = new SnakeNamingStrategy();

/**
 * Regression test: `SnakeNamingStrategy` PHAI giu nguyen ten cot explicit.
 *
 * Truoc do chi snake_case hoa property name va BO QUA tham so `customName`,
 * kien `@Column({ name: 'reviewed_by' })` tren property `reviewedById` bi doi
 * thanh `reviewed_by_id` -> SQL Server error 207 khi seed.
 */
describe('SnakeNamingStrategy', () => {
  it('giu nguyen ten cot explicit tu @Column({ name })', () => {
    expect(strategy.columnName('reviewedById', 'reviewed_by', [])).toBe('reviewed_by');
    expect(strategy.columnName('fullName', 'full_name', [])).toBe('full_name');
  });

  it('snake_case hoa property khong khai bao ten cot', () => {
    expect(strategy.columnName('reviewedById', undefined, [])).toBe('reviewed_by_id');
    expect(strategy.columnName('createdAt', undefined, [])).toBe('created_at');
    expect(strategy.columnName('id', undefined, [])).toBe('id');
  });

  describe('camelToSnake', () => {
    it('chuyen camelCase sang snake_case', () => {
      expect(camelToSnake('counselorId')).toBe('counselor_id');
      expect(camelToSnake('phq9Score')).toBe('phq9_score');
    });

    it('giu nguyen chu thuong va chu so', () => {
      expect(camelToSnake('gad7Id')).toBe('gad7_id');
    });
  });
});

/**
 * Moi cot trong entity phai resolve ra mot ten cot SQL hop le.
 * Bat duoc loi cua `SnakeNamingStrategy` doi ten nham.
 */
describe('entity columns resolve thanh ten cot hop le', () => {
  const storage = getMetadataArgsStorage();

  /** `${EntityName}.${propertyName}` -> ten cot sau naming strategy. */
  const resolved = new Map<string, string>();

  for (const entry of storage.columns) {
    const property = String(entry.propertyName);
    const customName = entry.options.name ? String(entry.options.name) : undefined;
    // `entry.target` la `Function | string`: TypeORM cho phep khai bao entity
    // duoi dang ten (string). Chi entity class moi co `.name` de doc.
    const targetName =
      typeof entry.target === 'string' ? entry.target : entry.target.name;
    resolved.set(`${targetName}.${property}`, strategy.columnName(property, customName, []));
  }

  it('co it nhat mot cot duoc resolve', () => {
    expect(resolved.size).toBeGreaterThan(200);
  });

  it('khong cot nao resolve ra ten rong hoac chua doi chu hoa', () => {
    for (const [key, column] of resolved) {
      expect(column, `${key} -> ten cot khong hop le`).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it('entity quan trong giu dung ten cot explicit', () => {
    // `reviewedById` co `name: 'reviewed_by'` — KHONG duoc thanh `reviewed_by_id`.
    expect(resolved.get('CounselorApproval.reviewedById')).toBe('reviewed_by');
    expect(resolved.get('HandoutSubmission.reviewedById')).toBe('reviewed_by');
  });

  it('moi entity trong ENTITIES deu co cot', () => {
    expect(ENTITIES.length).toBeGreaterThan(40);
    for (const entity of ENTITIES) {
      const hasColumn = [...resolved.keys()].some((key) =>
        key.startsWith(`${entity.name}.`),
      );
      expect(hasColumn, `${entity.name} khong co cot nao`).toBe(true);
    }
  });
});
