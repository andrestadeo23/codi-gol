import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { peyClient } from '../services/peyClient.js';
import {
  getOrderByChargeId,
  getOrderById,
  processPeyWebhook,
} from '../services/orderService.js';
import type { PeyWebhookEventType, PeyWebhookPayload } from '../types/domain.js';

export const devSimulatorRouter = Router();

const simulateSchema = z
  .object({
    orderId: z.string().uuid().optional(),
    peyChargeId: z.string().trim().min(4).optional(),
    outcome: z.enum(['approved', 'rejected', 'expired']).default('approved'),
    providerEventId: z.string().trim().min(4).max(120).optional(),
    simulateDuplicate: z.boolean().default(false),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((data) => Boolean(data.orderId || data.peyChargeId), {
    message: 'Debes proporcionar orderId o peyChargeId para simular el webhook.',
  });

const OUTCOME_TO_EVENT_TYPE: Record<
  'approved' | 'rejected' | 'expired',
  PeyWebhookEventType
> = {
  approved: 'payment.approved',
  rejected: 'payment.rejected',
  expired: 'payment.expired',
};

/**
 * POST /api/v1/dev/simulate-pey-webhook
 * Simulador de webhooks de Pey (solo habilitado fuera de producción).
 * Permite probar pagos aprobados, rechazados, expirados y reenvíos duplicados
 * pasando por la misma firma HMAC-SHA256 y lógica idempotente de `payment_events`.
 */
devSimulatorRouter.post('/simulate-pey-webhook', async (req, res, next) => {
  if (env.isProduction) {
    res.status(403).json({
      error: 'SIMULATOR_DISABLED',
      message: 'El simulador de webhooks está deshabilitado en producción.',
    });
    return;
  }

  try {
    const parsed = simulateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Parámetros inválidos para el simulador de webhook.',
        issues: parsed.error.flatten(),
      });
      return;
    }

    const {
      orderId,
      peyChargeId,
      outcome,
      providerEventId,
      simulateDuplicate,
      reason,
    } = parsed.data;

    const order = orderId
      ? await getOrderById(orderId)
      : peyChargeId
        ? await getOrderByChargeId(peyChargeId)
        : null;

    if (!order) {
      res.status(404).json({
        error: 'ORDER_NOT_FOUND',
        message: 'No se encontró la orden para simular el webhook de Pey.',
      });
      return;
    }

    const eventId =
      providerEventId ?? `pey_evt_sim_${crypto.randomBytes(6).toString('hex')}`;
    const eventType = OUTCOME_TO_EVENT_TYPE[outcome];

    const webhookPayload: PeyWebhookPayload = {
      event_id: eventId,
      event_type: eventType,
      charge_id: order.peyChargeId ?? `pey_chg_sim_${order.id.slice(0, 8)}`,
      order_id: order.id,
      folio_codi: `CODI-SIM-${order.id.slice(0, 8).toUpperCase()}`,
      amount: order.totalAmount,
      currency: 'MXN',
      paid_at: outcome === 'approved' ? new Date().toISOString() : undefined,
      reason:
        reason ??
        (outcome === 'rejected'
          ? 'Rechazado por el cuentahabiente en app bancaria (simulado)'
          : outcome === 'expired'
            ? 'Tiempo límite CoDi excedido (simulado)'
            : undefined),
      simulated: true,
    };

    // Firmamos y verificamos bajo Standard Webhooks (mismo esquema oficial de Pey)
    const rawBody = JSON.stringify(webhookPayload);
    const webhookTimestamp = String(Math.floor(Date.now() / 1000));
    const signature = peyClient.signStandardWebhook(
      eventId,
      webhookTimestamp,
      rawBody
    );
    const verification = peyClient.verifyStandardWebhook(rawBody, {
      webhookId: eventId,
      webhookTimestamp,
      webhookSignature: signature,
    });

    if (!verification.valid) {
      res.status(500).json({
        error: 'SIMULATOR_SIGNATURE_ERROR',
        message: 'No se pudo verificar la firma Standard Webhooks simulada.',
      });
      return;
    }

    const firstDelivery = await processPeyWebhook(webhookPayload);
    const duplicateDelivery = simulateDuplicate
      ? await processPeyWebhook(webhookPayload)
      : undefined;

    res.status(200).json({
      simulated: true,
      outcome,
      signatureHeader: signature,
      signatureScheme: verification.scheme,
      signatureVerified: verification.valid,
      webhookPayload,
      firstDelivery,
      ...(duplicateDelivery ? { duplicateDelivery } : {}),
    });
  } catch (error) {
    next(error);
  }
});
