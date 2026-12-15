import { Router } from 'express';
import { z } from 'zod';
import { requireStaffOrAdmin } from '../middleware/auth.js';
import { authenticateOperator } from '../services/authService.js';

export const authRouter = Router();

const loginSchema = z.object({
  role: z.enum(['ADMIN', 'STAFF']),
  passcode: z.string().min(1).max(128),
  operatorName: z.string().trim().min(2).max(80).optional(),
});

/**
 * POST /api/v1/auth/login
 * Autentica un operador (ADMIN o STAFF) con su clave operativa y emite un token firmado HMAC-SHA256.
 */
authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: 'Debes indicar rol (ADMIN o STAFF) y clave de acceso.',
      issues: parsed.error.flatten(),
    });
    return;
  }

  const session = authenticateOperator(parsed.data);
  if (!session) {
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Clave operativa incorrecta para el rol seleccionado.',
    });
    return;
  }

  res.status(200).json(session);
});

/**
 * GET /api/v1/auth/me
 * Valida la sesión Bearer actual y devuelve el rol y datos del operador autenticado.
 */
authRouter.get('/me', requireStaffOrAdmin, (req, res) => {
  const auth = req.auth!;
  res.status(200).json({
    user: {
      sub: auth.sub,
      role: auth.role,
      name: auth.name,
    },
    expiresAt: new Date(auth.exp * 1000).toISOString(),
  });
});
