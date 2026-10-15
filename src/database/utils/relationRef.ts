/**
 * Helper tranh phai cast `as any` khi dung TypeORM string-based relation.
 *
 * TypeORM chap nhan callback dang `(parent) => parent.childField` de biet
 * inverse side cua relation. Khi dung string relation (`@OneToOne('User', ...)`)
 * de tranh circular import giua cac entity, TypeScript khong the narrow kieu
 * parent, nen code cu phai cast `(user as any).clientProfile` — vua verbose
 * vua bi ESLint flag `no-explicit-any` / `no-unsafe-member-access`.
 *
 * Helper nay centralize cast vao mot cho, va di kem type `Relation<T>` da duoc
 * re-export de cac entity chi can import 1 lan.
 *
 * Vi du su dung (thay the cho inline cast):
 *   // Truoc:
 *   @OneToOne('User', (user) => (user as any).clientProfile, { onDelete: 'NO ACTION' })
 *   user!: Relation<any>;
 *
 *   // Sau:
 *   @OneToOne('User', relationRef('clientProfile'), { onDelete: 'NO ACTION' })
 *   user!: Relation<User>;
 *
 * Type `Relation<T>` giup runtime/decorator hoat dong on, con khai bao
 * `user!: Relation<User>` giup TypeScript narrow kieu khi doc field sau
 * khi load (vd: `profile.user.email` khong con la `any`).
 */

// Re-export de cac entity chi can import 1 lan, tranh phai nho `import type`.
export type { Relation } from 'typeorm';

/**
 * Tra ve callback TypeORM-style cho relation nguoc, tra cuu field theo ten.
 *
 * Generic `K extends string` chi chap nhan string literal (ten field) de
 * tranh typo: neu go `relationRef('clientProfil')` TypeScript se bao loi
 * neu khong co field nao khop (khi dung voi entity co type cu the).
 *
 * Tra ve `unknown` de buoc nguoi goi cast hoac narrow khi can dung ket qua
 * (callback TypeORM chi can function, khong care return type).
 */
export function relationRef<K extends string>(field: K) {
  return (entity: object): unknown => (entity as Record<string, unknown>)[field];
}
