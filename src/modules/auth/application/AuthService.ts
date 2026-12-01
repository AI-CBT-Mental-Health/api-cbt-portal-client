/**
 * Auth service — đăng ký, đăng nhập, xoay token, đăng xuất.
 *
 * ## Pha 4 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Bốn hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `repo.save(entity)` (insert hoặc update) | `db.insert(...)` / `db.update(...).set(...)` — tách rõ 2 nhánh |
 * | `repo.update({ id }, partial)` | `db.update(users).set(partial).where(eq(users.id, id))` |
 * | `findOne({ relations: { user: true } })` | `innerJoin(users)` — refresh token cần `user.status` |
 * | `datetime2` trả `Date` | cột `mode: 'string'` → driver trả **chuỗi ISO**; so sánh thời gian bằng `Date.parse()` |
 *
 * ## Vì sao `expiresAt`/`lockedUntil` so sánh bằng `Date.parse()`
 *
 * `datetime2({ mode: 'string' })` map driver value thành chuỗi ISO
 * (`2026-10-23T10:11:00.000Z`). Cột `mode: 'date'` sẽ trả `Date` nhưng khi
 * **ghi** thì TypeORM-style `new Date()` không parse được bởi driver MSSQL
 * (`node-mssql` cần chuỗi). Vì vậy toàn bộ service dùng **chuỗi ISO** cho
 * cả đọc lẫn ghi — nhất quán với `HomeVideoService` / `HandoutCatalogService`.
 */
import { and, eq, isNull } from 'drizzle-orm';

import {
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
  signAccessToken,
  verifyRefreshToken,
} from '../domain/token.js';
import { uuidV7 } from '../../../core/uuidV7.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { env } from '../../../config/env.js';
import { comparePassword, hashPassword } from './password.js';
import type { RegisterInput } from '../presentation/schemas.js';
import type { Role } from '../../../config/constants.js';
import type { Db } from '../../../database/db.js';
import type { UniqueCodeService } from '../../identity/application/UniqueCodeService.js';
import {
  clientProfiles,
  counselorProfiles,
  refreshTokens,
  users,
} from '../../../database/drizzle/schema.js';

export interface AuthUserResponse {
  id: string;
  legacyUserId?: string | null;
  email: string;
  fullName: string;
  /** Biệt danh — tên hiển thị duy nhất cho bên đối diện. */
  nickname: string;
  /** Mã định danh toàn cục (`@bong-7x3k`) — phân biệt người trùng biệt danh. */
  uniqueCode: string;
  identityConfirmedAt?: string | null;
  role: Role;
  avatar?: string;
}

export interface AuthResult {
  user: AuthUserResponse;
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface RequestContext {
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Row `users` đọc từ DB (cột `datetime2` là chuỗi ISO). */
type UserRow = typeof users.$inferSelect;

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly uniqueCodes: UniqueCodeService,
  ) {}

  /**
   * Đăng ký mới. Chỉ cho phép client | therapist (xem SELF_REGISTER_ROLES);
   * supervisor/admin chỉ được tạo qua seed.
   *
   * Biệt danh (`nickname`) là BẮT BUỘC — tên hiển thị duy nhất của user với
   * bên đối diện. Mã định danh (`uniqueCode`) do server sinh, unique toàn hệ
   * thống, để phân biệt hai người trùng biệt danh.
   */
  async register(input: RegisterInput, context: RequestContext): Promise<AuthResult> {
    const email = input.email.toLowerCase().trim();
    const existing = await this.findUserByEmail(email);
    if (existing) {
      throw AppError.conflict('Email đã được sử dụng');
    }

    const now = new Date().toISOString();
    const id = uuidV7();
    const nickname = input.nickname.trim();
    const uniqueCode = await this.uniqueCodes.generate(nickname);

    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id,
        email,
        fullName: input.fullName,
        nickname,
        uniqueCode,
        phone: input.phone ?? null,
        avatar: null,
        imagePublicId: null,
        role: input.role as Role,
        status: 'active',
        passwordHash: await hashPassword(input.password),
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: null,
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      if (input.role === 'client') {
        await tx.insert(clientProfiles).values({
          id: `clp-${id}`,
          userId: id,
          age: input.age ?? null,
          gender: input.gender ?? null,
          occupation: input.occupation ?? null,
          status: 'active',
          totalSessions: 0,
          anonCode: `c-${Math.random().toString(36).slice(2, 10)}`,
          assignedCounselorId: null,
          createdAt: now,
          updatedAt: now,
        });
      } else if (input.role === 'therapist') {
        await tx.insert(counselorProfiles).values({
          id: `cp-${id}`,
          userId: id,
          title: null,
          specialty: JSON.stringify([]),
          rating: 0,
          totalSessions: 0,
          pricePerSession: 0,
          experienceYears: 0,
          bio: null,
          approach: null,
          languages: JSON.stringify([]),
          certifications: JSON.stringify([]),
          nextAvailableAt: null,
          education: JSON.stringify([]),
          populationSuitability: JSON.stringify([]),
          crisisCompetent: false,
          maxSeverity: null,
          treatmentModalities: JSON.stringify([]),
          sessionFormats: JSON.stringify([]),
          location: null,
          responseTime: null,
          courseCount: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const saved = await this.findUserById(id);
    if (!saved) throw AppError.notFound('user');
    return this.issueTokens(saved, context);
  }

  /** Đăng nhập. Khoá tài khoản sau MAX_LOGIN_ATTEMPTS lần sai. */
  async login(email: string, password: string, context: RequestContext): Promise<AuthResult> {
    const normalized = email.toLowerCase().trim();
    const user = await this.findUserByEmail(normalized);

    // Thông báo giống nhau cho email sai và mật khẩu sai
    // (không lộ user tồn tại — chống user enumeration).
    if (!user) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS);
    }
    if (user.status === 'inactive') {
      throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE);
    }
    if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
      throw new AppError(ERROR_CODES.ACCOUNT_LOCKED);
    }

    const passwordOk = await comparePassword(password, user.passwordHash);

    if (!passwordOk) {
      await this.registerFailedAttempt(user);
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS);
    }

    await this.db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(users.id, user.id));

    const fresh = await this.findUserById(user.id);
    if (!fresh) throw AppError.notFound('user');

    return this.issueTokens(fresh, context);
  }

  /** Cấp lại access token từ refresh token hợp lệ (token rotation). */
  async refresh(refreshToken: string, context: RequestContext): Promise<AuthResult> {
    const tokenHash = hashRefreshToken(refreshToken);
    const stored = await this.findRefreshTokenWithUser(tokenHash);

    if (!stored || !verifyRefreshToken(refreshToken, stored.tokenHash)) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Mã làm mới phiên không hợp lệ');
    }
    if (stored.revokedAt) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Mã làm mới phiên đã bị thu hồi');
    }
    if (Date.parse(stored.expiresAt) < Date.now()) {
      throw new AppError(ERROR_CODES.TOKEN_EXPIRED, 'Mã làm mới phiên đã hết hạn');
    }
    if (stored.user.status !== 'active') {
      throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE);
    }

    // Rotate: thu hồi token cũ trước khi cấp token mới.
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(refreshTokens.id, stored.id));

    return this.issueTokens(stored.user, context);
  }

  /** Thu hồi refresh token của phiên hiện tại. */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = hashRefreshToken(refreshToken);
    const rows = await this.db
      .select()
      .top(1)
      .from(refreshTokens)
      .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt)));

    const stored = rows[0];
    if (!stored) return;

    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(eq(refreshTokens.id, stored.id));
  }

  /** Lấy thông tin user hiện tại. */
  async me(userId: string): Promise<AuthUserResponse> {
    const user = await this.findUserById(userId);
    if (!user) throw AppError.notFound('user');
    return this.toResponse(user);
  }

  /* -------------------------------------------------------------- helpers */

  /** Tìm user theo email — `email` có UNIQUE index nên tối đa 1 row. */
  private async findUserByEmail(email: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)));
    return rows[0];
  }

  /** Tìm user theo id (khoá chính). */
  private async findUserById(id: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return rows[0];
  }

  /**
   * Refresh token + user.
   *
   * `token_hash` có UNIQUE index nên tối đa 1 row — không cần `TOP 1` sau
   * `innerJoin` (driver MSSQL của Drizzle 1.0 RC không cho `.top()` sau join).
   */
  private async findRefreshTokenWithUser(
    tokenHash: string,
  ): Promise<(typeof refreshTokens.$inferSelect & { user: UserRow }) | undefined> {
    const rows = await this.db
      .select({
        id: refreshTokens.id,
        createdAt: refreshTokens.createdAt,
        updatedAt: refreshTokens.updatedAt,
        deletedAt: refreshTokens.deletedAt,
        userId: refreshTokens.userId,
        tokenHash: refreshTokens.tokenHash,
        expiresAt: refreshTokens.expiresAt,
        revokedAt: refreshTokens.revokedAt,
        userAgent: refreshTokens.userAgent,
        ipAddress: refreshTokens.ipAddress,
        user: users,
      })
      .from(refreshTokens)
      .innerJoin(users, eq(users.id, refreshTokens.userId))
      .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.deletedAt)));

    return rows[0];
  }

  private async registerFailedAttempt(user: UserRow): Promise<void> {
    const attempts = user.failedLoginAttempts + 1;
    const shouldLock = attempts >= env.MAX_LOGIN_ATTEMPTS;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + env.LOCK_DURATION_MINUTES * 60 * 1000).toISOString()
      : null;

    await this.db
      .update(users)
      .set({
        failedLoginAttempts: attempts,
        lockedUntil,
        status: shouldLock ? 'locked' : user.status,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(users.id, user.id));
  }

  /** Cấp access + refresh token, lưu hash refresh token vào DB. */
  private async issueTokens(user: UserRow, context: RequestContext): Promise<AuthResult> {
    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      // Cột `role` là `nvarchar` → Drizzle suy ra `string`; enum thật nằm ở
      // `CHECK CK_users_role` (xem `drizzle/enum-checks.ts`).
      role: user.role as Role,
      fullName: user.fullName,
    });

    const refreshToken = generateRefreshToken();
    const now = new Date().toISOString();
    await this.db.insert(refreshTokens).values({
      id: `rt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshTokenExpiry().toISOString(),
      revokedAt: null,
      userAgent: context.userAgent ?? null,
      ipAddress: context.ipAddress ?? null,
      createdAt: now,
      updatedAt: now,
    });

    return {
      user: this.toResponse(user),
      accessToken,
      refreshToken,
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    };
  }

  /** Chuyển row sang shape `MockUser` mà frontend đang đọc. */
  private toResponse(user: UserRow): AuthUserResponse {
    const base: AuthUserResponse = {
      id: user.id,
      legacyUserId: user.legacyUserId,
      email: user.email,
      fullName: user.fullName,
      nickname: user.nickname,
      uniqueCode: user.uniqueCode,
      identityConfirmedAt: user.identityConfirmedAt ?? null,
      role: user.role as Role,
    };
    if (user.avatar) base.avatar = user.avatar;
    return base;
  }
}
