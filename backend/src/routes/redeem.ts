import { Router } from 'express';
import { z } from 'zod';
import { requireStaffOrAdmin } from '../middleware/auth.js';
import { redeemOrderByToken } from '../services/orderService.js';

export const redeemRouter = Router();

const redeemSchema = z.object({
  redemptionToken: z.string().trim().min(16),
});

/**
 * POST /api/v1/redeem
 * Valida la firma del QR y quema el pase de forma atómica (`PAID -> REDEEMED`).
 * Cualquier segundo intento devuelve `409 Conflict (ALREADY_REDEEMED)`.
 */
redeemRouter.post('/', requireStaffOrAdmin, async (req, res, next) => {
  try {
    const parsed = redeemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Debes enviar un redemptionToken válido.',
        issues: parsed.error.flatten(),
      });
      return;
    }

    const result = await redeemOrderByToken(parsed.data.redemptionToken);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
