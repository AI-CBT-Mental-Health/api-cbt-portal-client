/**
 * Auth schemas (Zod) — presentation layer.
 * Moi truong san xuat deu validate qua day truoc khi chay use case.
 */
import { z } from 'zod';
import { ROLES, SELF_REGISTER_ROLES } from '../../../config/constants.js';

const passwordSchema = z
  .string()
  .min(8, 'Mat khau toi thieu 8 ky tu')
  .max(72, 'Mat khau toi da 72 ky tu')
  .regex(/[a-z]/, 'Mat khau phai co chu thuong')
  .regex(/[A-Z]/, 'Mat khau phai co chu hoa')
  .regex(/[0-9]/, 'Mat khau phai co chu so');

/** Chi client | therapist duoc tu dang ky. */
const selfRegisterRole = z.enum(
  SELF_REGISTER_ROLES as unknown as readonly [string, ...string[]],
) as z.ZodType<string>;

export const registerSchema = z.object({
  email: z.string().email('Email khong hop le').max(255).toLowerCase().trim(),
  password: passwordSchema,
  fullName: z.string().min(2, 'Ho ten toi thieu 2 ky tu').max(255).trim(),
  phone: z.string().max(20).optional(),
  role: selfRegisterRole.default('client'),
  // Thong tin lam sang ban dau
  age: z.number().int().min(12).max(120).optional(),
  gender: z.string().max(20).optional(),
  occupation: z.string().max(255).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().email('Email khong hop le').max(255).toLowerCase().trim(),
  password: z.string().min(1, 'Mat khau khong duoc de trong').max(72),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(10, 'Refresh token khong hop le'),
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
