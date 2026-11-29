/**
 * Auth schemas (Zod) — presentation layer.
 * Moi truong san xuat deu validate qua day truoc khi chay use case.
 */
import { z } from 'zod';
import { ROLES, SELF_REGISTER_ROLES } from '../../../config/constants.js';

const passwordSchema = z
  .string()
  .min(8, 'Mật khẩu tối thiểu 8 ký tự')
  .max(72, 'Mật khẩu đã tối đa 72 ký tự')
  .regex(/[a-z]/, 'Mật khẩu phải có chữ thường')
  .regex(/[A-Z]/, 'Mật khẩu phải có chữ hoa')
  .regex(/[0-9]/, 'Mật khẩu phải có chữ số');

/** Chi client | therapist duoc tu dang ky. */
const selfRegisterRole = z.enum(
  SELF_REGISTER_ROLES as unknown as readonly [string, ...string[]],
) as z.ZodType<string>;

export const registerSchema = z.object({
  email: z.string().email('Email không hợp lệ').max(255).toLowerCase().trim(),
  password: passwordSchema,
  fullName: z.string().min(2, 'Họ tên tối thiểu 2 ký tự').max(255).trim(),
  /**
   * Bien danh — BAT BUOC.
   *
   * Ten hien thi duy nhat cua mot user voi ben doi dien (client <-> therapist).
   * Co the trung giua cac user; phan biet bang `unique_code` (ma dinh danh
   * toan cuc, sinh o server).
   */
  nickname: z.string().trim().min(2, 'Biệt danh tối thiểu 2 ký tự').max(100),
  phone: z.string().max(20).optional(),
  role: selfRegisterRole.default('client'),
  // Thong tin lam sang ban dau
  age: z.number().int().min(12).max(120).optional(),
  gender: z.string().max(20).optional(),
  occupation: z.string().max(255).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().email('Email không hợp lệ').max(255).toLowerCase().trim(),
  password: z.string().min(1, 'Mật khẩu không được để trống').max(72),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(10, 'Mã làm mới phiên không hợp lệ'),
});

export type RefreshInput = z.infer<typeof refreshSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(72),
  newPassword: passwordSchema,
});

export const idParamSchema = z.object({
  id: z.string().min(1).max(64),
});

export const roleQuerySchema = z.object({
  role: z.enum(ROLES).optional(),
});
