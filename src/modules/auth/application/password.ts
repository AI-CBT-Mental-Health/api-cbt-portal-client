import bcrypt from 'bcryptjs';
import { env } from '../../../config/env.js';

/**
 * bcryptjs thay cho argon2: argon2 la native module, de fail build tren
 * Windows. bcryptjs la JS thuan, khong can biennh dich.
 */

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}

export async function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
