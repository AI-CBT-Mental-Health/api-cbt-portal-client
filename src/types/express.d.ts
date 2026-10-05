// Tu `src/types/` phai len mot cap moi den `src/config/` — `../../` se tro
// toi `config/` o goc repo (khong ton tai), kien `Request.user.role` bi phai
// "error typed" va moi truy cap no deu bao unsafe.
import type { Role } from '../config/constants.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  fullName: string;
}

declare global {
   
  namespace Express {
    interface Request {
      /** Nguoi dung da xac thuc, do auth middleware gan. */
      user?: AuthenticatedUser;
      /** Query da qua Zod — xem core/http/validate.ts. */
      validatedQuery?: unknown;
    }
  }
}

export {};
