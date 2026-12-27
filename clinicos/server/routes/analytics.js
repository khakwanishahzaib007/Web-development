import { Router } from 'express';
import { allow } from '../auth.js';
import { clinicNow } from '../lib/time.js';
import { date, parse } from '../lib/validate.js';
import { dailyAnalytics } from '../services/analytics.js';

export function analyticsRoutes() {
  const router = Router();
  router.get('/', allow('analytics:read'), async (req, res) => {
    const today = clinicNow(req.clinic.timezone).date;
    res.json({ today, ...(await dailyAnalytics(req.store, req.clinic, parse(date, req.query.date ?? today))) });
  });
  return router;
}
