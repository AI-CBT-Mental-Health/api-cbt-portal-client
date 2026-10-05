import { DefaultNamingStrategy } from 'typeorm';

export function camelToSnake(propertyName: string): string {
  return propertyName.replace(/([A-Z])/g, (_match, letter: string) => `_${letter.toLowerCase()}`);
}

/**
 * Naming strategy snake_case.
 *
 * Extend `DefaultNamingStrategy` de thua ke day du interface — chi ghi de
 * `columnName`. Ten cot explicit trong entity (`@Column({ name: 'full_name' })`)
 * van duoc uu tien; strategy nay chi ap dung cho cot/entity khong khai
 * bao `name`.
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy {
  override columnName(
    propertyName: string,
    _tableOrName: unknown,
    _embeddedPrefixes: string[],
  ): string {
    return camelToSnake(propertyName);
  }
}
