import type { RequestHandler } from 'express';
import { cacheInvalidate } from './index.js';

export const invalidateReportsAfterWrite: RequestHandler = (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        void cacheInvalidate('v1:reports:*');
      }
    });
  }
  next();
};
