import { Router, type Request } from 'express';
import { z } from 'zod';
import { peyClient as defaultPeyClient, type PeyClient } from '../services/peyClient.js';
import {
  processPeyWebhook as defaultProcessPeyWebhook,
  type ProcessWebhookResult,
} from '../services/orderService.js';
import type { PeyWebhookEventType, PeyWebhookPayload } from '../types/domain.js';

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export interface WebhooksRouterDeps {
  peyClient?: Pick<PeyClient, 'verifyStandardWebhook'>;
  processPeyWebhook?: (payload: PeyWebhookPayload) => Promise<ProcessWebhookResult>;
}

/**
 * Sobre mínimo de cualquier webhook oficial de Pey (`docs.pey.mx`):
 * incluye `type` (p. ej. `codi.qr.payment_received`, `bank_account.activated`,
 * `payment_link.status_updated`, etc.).
 */
const officialPeyEnvelopeSchema = z.object({
  type: z.string().trim().min(1).max(120),
});

/**
 * Esquema oficial de webhooks de pago QR CoDi de Pey (`docs.pey.mx`):
 * Ejemplo: { type: "codi.qr.payment_received", codiQrId, transactionId, amount, concept, numRef, datePaid }
 */
const officialPeyQrWebhookSchema = z.object({
  type: z.string().trim().min(1).max(120),
  codiQrId: z.string().trim().min(4).max(120),
  transactionId: z.string().trim().min(4).max(120).optional(),
  amount: z.coerce.number().positive(),
  concept: z.string().optional(),
  numRef: z.union([z.string(), z.number()]).optional(),
  datePaid: z.union([z.number(), z.string()]).optional(),
  apiKeyId: z.string().optional(),
});

/**
 * Esquema interno / simulador (compatibilidad hacia atrás).
 */
const internalPeyWebhookSchema = z.object({
  event_id: z.string().trim().min(4).max(120),
  event_type: z.enum(['payment.approved', 'payment.rejected', 'payment.expired']),
  charge_id: z.string().trim().min(4).max(120),
  order_id: z.string().uuid().optional(),
  folio_codi: z.string().trim().min(1).max(120),
  amount: z.number().positive(),
  currency: z.literal('MXN').default('MXN'),
  paid_at: z.string().optional(),
  reason: z.string().optional(),
  simulated: z.boolean().optional(),
});

export function mapOfficialEventType(type: string): PeyWebhookEventType | null {
  const normalized = type.trim().toLowerCase();

  if (
    normalized === 'codi.qr.payment_received' ||
    normalized === 'codi.payment_received' ||
    normalized === 'payment.approved'
  ) {
    return 'payment.approved';
  }

  const isQrOrGenericPayment =
    normalized.startsWith('codi.qr.') ||
    normalized.startsWith('codi.payment') ||
    normalized.startsWith('payment.');

  if (!isQrOrGenericPayment) {
    return null;
  }

  if (normalized.includes('expired')) {
    return 'payment.expired';
  }
  if (
    normalized.includes('rejected') ||
    normalized.includes('failed') ||
    normalized.includes('cancelled')
  ) {
    return 'payment.rejected';
  }
  return null;
}

export function normalizePeyWebhookBody(
  body: unknown,
  webhookIdHeader?: string
): PeyWebhookPayload | { ignored: true; type: string } | null {
  // 1. Si trae `type` (formato oficial de Pey), clasificamos primero antes de exigir campos de QR.
  //    Así eventos legítimos como activación de cuenta bancaria o payment links responden 200 OK (ignored).
  const envelope = officialPeyEnvelopeSchema.safeParse(body);
  if (envelope.success) {
    const mapped = mapOfficialEventType(envelope.data.type);
    if (!mapped) {
      return { ignored: true, type: envelope.data.type };
    }

    const officialQr = officialPeyQrWebhookSchema.safeParse(body);
    if (!officialQr.success) {
      return null;
    }

    const paidAt =
      typeof officialQr.data.datePaid === 'number'
        ? new Date(officialQr.data.datePaid * 1000).toISOString()
        : typeof officialQr.data.datePaid === 'string'
          ? officialQr.data.datePaid
          : undefined;

    const eventId =
      webhookIdHeader?.trim() ||
      officialQr.data.transactionId ||
      `${officialQr.data.type}:${officialQr.data.codiQrId}`;

    return {
      event_id: eventId,
      event_type: mapped,
      charge_id: officialQr.data.codiQrId,
      folio_codi: String(
        officialQr.data.numRef ??
          officialQr.data.transactionId ??
          officialQr.data.codiQrId
      ),
      amount: officialQr.data.amount,
      currency: 'MXN',
      paid_at: paidAt,
      raw_provider_type: officialQr.data.type,
    };
  }

  // 2. Esquema interno / simulador de desarrollo
  const internal = internalPeyWebhookSchema.safeParse(body);
  if (internal.success) {
    return internal.data;
  }

  return null;
}

/**
 * Crea el router de webhooks de Pey (con inyección de dependencias opcional para pruebas).
 *
 * POST /api/v1/webhooks/pey
 * 1. Exige `Content-Type: application/json`.
 * 2. Verifica firma **Standard Webhooks** (`webhook-id`, `webhook-timestamp`, `webhook-signature`
 *    con `whsec_...`) sobre `rawBody`, o `X-Pey-Signature` en pruebas locales.
 * 3. Clasifica el evento oficial de Pey: si no es de pago QR (p. ej. activación de cuenta bancaria),
 *    registra el evento verificado en logs y responde `200 OK` (`ignored: true`).
 * 4. Si es pago QR (`codi.qr.payment_received`, etc.), normaliza y procesa de forma idempotente
 *    en `payment_events` (`UNIQUE(provider_event_id)`).
 */
export function createWebhooksRouter(deps: WebhooksRouterDeps = {}) {
  const router = Router();
  const client = deps.peyClient ?? defaultPeyClient;
  const processWebhook = deps.processPeyWebhook ?? defaultProcessPeyWebhook;

  router.post('/pey', async (req: RawBodyRequest, res, next) => {
    try {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Los webhooks de Pey deben enviarse como application/json.',
        });
        return;
      }

      const rawPayload =
        req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');

      const webhookId = req.header('webhook-id') ?? undefined;
      const verification = client.verifyStandardWebhook(rawPayload, {
        webhookId,
        webhookTimestamp: req.header('webhook-timestamp') ?? undefined,
        webhookSignature: req.header('webhook-signature') ?? undefined,
        legacySignature: req.header('X-Pey-Signature') ?? undefined,
      });

      if (!verification.valid) {
        console.warn('[Pey Webhook] Firma rechazada (401):', {
          reason: verification.reason ?? 'INVALID_WEBHOOK_SIGNATURE',
          hasWebhookId: Boolean(webhookId),
          hasWebhookTimestamp: Boolean(req.header('webhook-timestamp')),
          hasWebhookSignature: Boolean(req.header('webhook-signature')),
          hasLegacySignature: Boolean(req.header('X-Pey-Signature')),
          bodyKeys:
            req.body && typeof req.body === 'object'
              ? Object.keys(req.body as Record<string, unknown>)
              : [],
        });
        res.status(401).json({
          error: verification.reason ?? 'INVALID_WEBHOOK_SIGNATURE',
          message:
            'Firma criptográfica del webhook de Pey inválida, ausente o fuera de ventana temporal.',
        });
        return;
      }

      const normalized = normalizePeyWebhookBody(req.body, webhookId);
      if (!normalized) {
        console.warn('[Pey Webhook] Payload rechazado (400):', {
          webhookId: webhookId ?? null,
          signatureScheme: verification.scheme,
          body: req.body,
        });
        res.status(400).json({
          error: 'INVALID_WEBHOOK_PAYLOAD',
          message: 'El cuerpo del webhook de Pey no cumple el esquema esperado.',
        });
        return;
      }

      if ('ignored' in normalized) {
        console.info('[Pey Webhook] Evento verificado y recibido (ignorado por tipo):', {
          webhookId: webhookId ?? null,
          eventType: normalized.type,
          signatureScheme: verification.scheme,
          keys:
            req.body && typeof req.body === 'object'
              ? Object.keys(req.body as Record<string, unknown>)
              : [],
        });

        res.status(200).json({
          received: true,
          ignored: true,
          eventType: normalized.type,
          webhookId: webhookId ?? null,
          signatureScheme: verification.scheme,
        });
        return;
      }

      const result = await processWebhook(normalized);
      console.info('[Pey Webhook] Evento de pago procesado:', {
        webhookId: webhookId ?? null,
        providerEventId: result.providerEventId,
        eventType: normalized.raw_provider_type ?? normalized.event_type,
        duplicate: result.duplicate,
        orderId: result.order?.id ?? null,
        orderStatus: result.order?.status ?? null,
        signatureScheme: verification.scheme,
      });

      res.status(200).json({
        ...result,
        signatureScheme: verification.scheme,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const webhooksRouter = createWebhooksRouter();
