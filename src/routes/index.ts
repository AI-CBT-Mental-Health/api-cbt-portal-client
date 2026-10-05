import { Router } from 'express';
import type { DataSource } from 'typeorm';
import type { NextFunction, Request, Response } from 'express';
import { createAuthRouter } from '../modules/auth/presentation/auth.routes.js';
import { createContentRouter } from '../modules/content/presentation/content.routes.js';
import { createCounselorsRouter } from '../modules/counselors/presentation/counselors.routes.js';
import { createClientsRouter } from '../modules/clients/presentation/clients.routes.js';
import { createTreatmentRouter } from '../modules/treatment/presentation/treatment.routes.js';
import { createTherapySessionsRouter } from '../modules/therapy-sessions/presentation/sessions.routes.js';
import { createQuizRouter } from '../modules/quiz/presentation/quiz.routes.js';
import { createCrisisRouter } from '../modules/crisis/presentation/crisis.routes.js';
import { createAlertsRouter } from '../modules/alerts/presentation/alerts.routes.js';
import { createAuditRouter } from '../modules/audit/presentation/audit.routes.js';
import { createDashboardRouter } from '../modules/dashboard/presentation/dashboard.routes.js';

/** Gom toan bo router v1. */
export function createV1Router(dataSource: DataSource): Router {
  const router = Router();

  // Health — public, khong can auth
  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.get('/health/ready', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      if (!dataSource.isInitialized) {
        res.status(503).json({ status: 'not-ready', database: 'disconnected' });
        return;
      }
      await dataSource.query('SELECT 1');
      res.json({ status: 'ok', database: 'connected' });
    } catch (error) {
      next(error);
    }
  });

  // 20 resource GET — khop 1-1 voi ten file trong public/data cua frontend
  router.use('/', createContentRouter(dataSource));
  router.use('/counselors', createCounselorsRouter(dataSource));
  router.use('/clients', createClientsRouter(dataSource));
  router.use('/curricula', createTreatmentRouter(dataSource));
  router.use('/schedule', createTherapySessionsRouter(dataSource));
  router.use('/quizzes', createQuizRouter(dataSource));
  router.use('/crisis', createCrisisRouter(dataSource));
  router.use('/alerts', createAlertsRouter(dataSource));
  router.use('/dashboard', createDashboardRouter(dataSource));
  router.use('/audit', createAuditRouter(dataSource));
  router.use('/auth', createAuthRouter(dataSource));

  return router;
}
