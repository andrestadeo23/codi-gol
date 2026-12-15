import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import {
  verifyAuthToken,
  type AuthTokenPayload,
  type OperatorRole,
} from '../services/authService.js';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthTokenPayload;
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('Authorization')?.trim();
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

export function createRequireRoleMiddleware(
  allowedRoles: OperatorRole[],
  options?: { secret?: string }
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Se requiere autenticación operativa (Authorization: Bearer <token>).',
      });
      return;
    }

    const secret = options?.secret ?? env.authTokenSecret;
    const verification = verifyAuthToken(token, secret);
    if (!verification.valid || !verification.payload) {
      const expired = verification.reason === 'TOKEN_EXPIRED';
      res.status(401).json({
        error: expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: expired
          ? 'Tu sesión operativa expiró. Vuelve a iniciar sesión.'
          : 'Token de sesión inválido o alterado.',
      });
      return;
    }

    if (!allowedRoles.includes(verification.payload.role)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: `Tu rol (${verification.payload.role}) no tiene permisos para esta operación. Se requiere: ${allowedRoles.join(' o ')}.`,
      });
      return;
    }

    req.auth = verification.payload;
    next();
  };
}

export const requireAdmin = createRequireRoleMiddleware(['ADMIN']);
export const requireStaffOrAdmin = createRequireRoleMiddleware(['STAFF', 'ADMIN']);
