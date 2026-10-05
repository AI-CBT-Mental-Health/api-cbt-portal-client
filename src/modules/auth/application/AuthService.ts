import { IsNull } from 'typeorm';
import type { DataSource, Repository } from 'typeorm';
import { RefreshToken, User } from '../../../database/entities/index.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
  signAccessToken,
  verifyRefreshToken,
} from '../domain/token.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { env } from '../../../config/env.js';
import { comparePassword, hashPassword } from './password.js';
import type { RegisterInput } from '../presentation/schemas.js';
import type { Role } from '../../../config/constants.js';

export interface AuthUserResponse {
  id: string;
  email: string;
  fullName: string;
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

export class AuthService {
  constructor(private readonly dataSource: DataSource) {}

  private get userRepo(): Repository<User> {
    return this.dataSource.getRepository(User);
  }

  private get tokenRepo(): Repository<RefreshToken> {
    return this.dataSource.getRepository(RefreshToken);
  }

  /**
   * Dang ky moi. Chi cho phep client | therapist (xem SELF_REGISTER_ROLES);
   * supervisor/admin chi duoc tao qua seed.
   */
  async register(input: RegisterInput, context: RequestContext): Promise<AuthResult> {
    const email = input.email.toLowerCase().trim();
    const existing = await this.userRepo.findOne({ where: { email } });
    if (existing) {
      throw AppError.conflict('Email da duoc su dung');
    }

    const user = this.userRepo.create({
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      email,
      fullName: input.fullName,
      phone: input.phone ?? null,
      avatar: null,
      role: input.role as Role,
      status: 'active',
      passwordHash: await hashPassword(input.password),
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      joinedAt: new Date(),
    });

    const saved = await this.userRepo.save(user);
    return this.issueTokens(saved, context);
  }

  /** Dang nhap. Khoa tai khoan sau MAX_LOGIN_ATTEMPTS lan sai. */
  async login(email: string, password: string, context: RequestContext): Promise<AuthResult> {
    const normalized = email.toLowerCase().trim();
    const user = await this.userRepo.findOne({ where: { email: normalized } });

    // Thong bao giong nhau cho email sai va mat khau sai
    // (khong lo user ton tai — chong user enumeration).
    if (!user) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS);
    }
    if (user.status === 'inactive') {
      throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE);
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AppError(ERROR_CODES.ACCOUNT_LOCKED);
    }

    const passwordOk = await comparePassword(password, user.passwordHash);

    if (!passwordOk) {
      await this.registerFailedAttempt(user);
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS);
    }

    await this.userRepo.update(
      { id: user.id },
      { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    );
    const fresh = await this.userRepo.findOneByOrFail({ id: user.id });

    return this.issueTokens(fresh, context);
  }

  /** Cap lai access token tu refresh token hop le (token rotation). */
  async refresh(refreshToken: string, context: RequestContext): Promise<AuthResult> {
    const tokenHash = hashRefreshToken(refreshToken);
    const stored = await this.tokenRepo.findOne({
      where: { tokenHash },
      relations: { user: true },
    });

    if (!stored || !verifyRefreshToken(refreshToken, stored.tokenHash)) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Refresh token khong hop le');
    }
    if (stored.revokedAt) {
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Refresh token da bi thu hoi');
    }
    if (stored.expiresAt.getTime() < Date.now()) {
      throw new AppError(ERROR_CODES.TOKEN_EXPIRED, 'Refresh token da het han');
    }
    if (stored.user.status !== 'active') {
      throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE);
    }

    // Rotate: thu hoi token cu truoc khi cap token moi.
    stored.revokedAt = new Date();
    await this.tokenRepo.save(stored);

    return this.issueTokens(stored.user, context);
  }

  /** Thu hoi refresh token cua phien hien tai. */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = hashRefreshToken(refreshToken);
    const stored = await this.tokenRepo.findOne({
      where: { tokenHash, revokedAt: IsNull() },
    });
    if (stored) {
      stored.revokedAt = new Date();
      await this.tokenRepo.save(stored);
    }
  }

  /** Lay thong tin user hien tai. */
  async me(userId: string): Promise<AuthUserResponse> {
    const user = await this.userRepo.findOneByOrFail({ id: userId });
    return this.toResponse(user);
  }

  private async registerFailedAttempt(user: User): Promise<void> {
    const attempts = user.failedLoginAttempts + 1;
    const shouldLock = attempts >= env.MAX_LOGIN_ATTEMPTS;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + env.LOCK_DURATION_MINUTES * 60 * 1000)
      : null;

    await this.userRepo.update(
      { id: user.id },
      {
        failedLoginAttempts: attempts,
        lockedUntil,
        status: shouldLock ? 'locked' : user.status,
      },
    );
  }

  /** Cap access + refresh token, luu hash refresh token vao DB. */
  private async issueTokens(user: User, context: RequestContext): Promise<AuthResult> {
    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
    });

    const refreshToken = generateRefreshToken();
    await this.tokenRepo.save(
      this.tokenRepo.create({
        id: `rt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshTokenExpiry(),
        revokedAt: null,
        userAgent: context.userAgent ?? null,
        ipAddress: context.ipAddress ?? null,
      }),
    );

    return {
      user: this.toResponse(user),
      accessToken,
      refreshToken,
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    };
  }

  /** Chuyen entity sang shape `MockUser` ma frontend dang doc. */
  private toResponse(user: User): AuthUserResponse {
    const base: AuthUserResponse = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    };
    if (user.avatar) base.avatar = user.avatar;
    return base;
  }
}
