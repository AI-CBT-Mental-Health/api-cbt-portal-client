import { DefaultNamingStrategy } from 'typeorm';

export function camelToSnake(propertyName: string): string {
  return propertyName.replace(/([A-Z])/g, (_match, letter: string) => `_${letter.toLowerCase()}`);
}

/**
 * Naming strategy snake_case.
 *
 * Chi ghi de `columnName` va giu nguyen phan con lai cua `DefaultNamingStrategy`
 * de thua ke day du interface.
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy {
  /**
   * Ten cot explicit trong entity (`@Column({ name: 'reviewed_by' })`) phai
   * duoc ton trong nguyen — chi cot KHONG khai bao `name` moi snake_case hoa.
   *
   * BO QUA tham so nay se lam `@Column({ name: 'reviewed_by' })` tren property
   * `reviewedById` bi doi thanh `reviewed_by_id`, khac het cot trong DB va
   * sinh loi SQL Server 207 ("Invalid column name").
   */
  override columnName(
    propertyName: string,
    customName: string | undefined,
    _embeddedPrefixes: string[],
  ): string {
    if (customName) return customName;
    return camelToSnake(propertyName);
  }
}
