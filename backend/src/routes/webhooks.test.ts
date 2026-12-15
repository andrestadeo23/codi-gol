import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { PeyClient } from '../services/peyClient.js';
import type { PeyWebhookPayload } from '../types/domain.js';
import {
  createWebhooksRouter,
  normalizePeyWebhookBody,
  type RawBodyRequest,
} from './webhooks.js';

interface MockHttpResult {
  statusCode: number;
  body: Record<string, unknown>;
}

async function invokeWebhookPost(
  router: ReturnType<typeof createWebhooksRouter>,
  options: {
    headers: Record<string, string>;
    rawBody: string;
    parsedBody: unknown;
  }
): Promise<MockHttpResult> {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(options.headers).map(([k, v]) => [k.toLowerCase(), v])
  );

  return new Promise<MockHttpResult>((resolve, reject) => {
    let statusCode = 200;

    const req = {
      method: 'POST',
      url: '/pey',
      originalUrl: '/api/v1/webhooks/pey',
      headers: normalizedHeaders,
      body: options.parsedBody,
      rawBody: Buffer.from(options.rawBody, 'utf8'),
      header(name: string) {
        return normalizedHeaders[name.toLowerCase()];
      },
      is(type: string) {
        const ct = normalizedHeaders['content-type'] ?? '';
        return ct.toLowerCase().includes(type.toLowerCase()) ? type : false;
      },
    } as unknown as RawBodyRequest;

    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: Record<string, unknown>) {
        resolve({ statusCode, body: payload });
        return res;
      },
    } as unknown as Response;

    router(req as Request, res, (err?: unknown) => {
      if (err) reject(err);
      else reject(new Error('Router did not handle POST /pey'));
    });
  });
}

test('normalizePeyWebhookBody ignora eventos oficiales de Pey ajenos a pagos QR (sin exigir codiQrId ni amount)', () => {
  const bankActivated = normalizePeyWebhookBody(
    {
      type: 'bank_account.activated',
      bankAccountId: '01JBAVWE4NS5TGXHWGMX3KH23Q',
      status: 'ACTIVE',
      apiKeyId: '01M3QMMR6X9CBVDY1SF3G8QBJW',
    },
    'msg_bank_01'
  );
  assert.deepEqual(bankActivated, {
    ignored: true,
    type: 'bank_account.activated',
  });

  // Incluso si contiene "rejected" o "expired" en otro dominio, no debe fallar esperando codiQrId
  const bankRejected = normalizePeyWebhookBody({
    type: 'bank_account.rejected',
    bankAccountId: '01JBAVWE4NS5TGXHWGMX3KH23Q',
  });
  assert.deepEqual(bankRejected, {
    ignored: true,
    type: 'bank_account.rejected',
  });

  const paymentLinkUpdate = normalizePeyWebhookBody({
    type: 'payment_link.status_updated',
    paymentLinkId: '01PL123456',
    status: 'PAID',
    remainingAmount: 0,
  });
  assert.deepEqual(paymentLinkUpdate, {
    ignored: true,
    type: 'payment_link.status_updated',
  });

  const pushPayment = normalizePeyWebhookBody({
    type: 'codi.pn.payment_received',
    transactionId: '01M3QR5E7XHXMNZDEPFH3JAWS0',
    amount: 100,
  });
  assert.deepEqual(pushPayment, {
    ignored: true,
    type: 'codi.pn.payment_received',
  });
});

test('normalizePeyWebhookBody valida eventos codi.qr.payment_received y rechaza pagos QR malformados', () => {
  const validQr = normalizePeyWebhookBody(
    {
      type: 'codi.qr.payment_received',
      codiQrId: '01HXYZQR1234567890ABCDEFGH',
      transactionId: '01HXYZTXN1234567890RSTUVWX',
      amount: 0.01,
      numRef: '1234567',
      datePaid: 1790724818,
    },
    'msg_qr_01'
  );

  assert.ok(validQr && !('ignored' in validQr));
  assert.equal(validQr.event_id, 'msg_qr_01');
  assert.equal(validQr.event_type, 'payment.approved');
  assert.equal(validQr.charge_id, '01HXYZQR1234567890ABCDEFGH');
  assert.equal(validQr.amount, 0.01);

  // Evento QR de pago sin codiQrId debe retornar null -> 400
  const malformedQr = normalizePeyWebhookBody({
    type: 'codi.qr.payment_received',
    amount: 10,
  });
  assert.equal(malformedQr, null);

  // Payload arbitrario sin `type` ni campos internos debe retornar null -> 400
  assert.equal(normalizePeyWebhookBody({ foo: 'bar' }), null);
});

test('POST /api/v1/webhooks/pey responde 200 OK (ignored) a eventos reales no-QR firmados con Standard Webhooks', async () => {
  const whsec = `whsec_${Buffer.from('pey_real_webhook_secret_32_bytes').toString('base64')}`;
  const client = new PeyClient({ mockMode: true, webhookSecret: whsec });
  const processed: PeyWebhookPayload[] = [];
  const router = createWebhooksRouter({
    peyClient: client,
    processPeyWebhook: async (payload) => {
      processed.push(payload);
      return {
        received: true,
        duplicate: false,
        providerEventId: payload.event_id,
        order: null,
      };
    },
  });

  // 1. Evento real no-QR (p. ej. activación de cuenta bancaria) con firma Standard Webhooks válida
  const bankPayload = {
    type: 'bank_account.status_updated',
    bankAccountId: '01JBAVWE4NS5TGXHWGMX3KH23Q',
    status: 'ACTIVE',
    apiKeyId: '01M3QMMR6X9CBVDY1SF3G8QBJW',
  };
  const bankBody = JSON.stringify(bankPayload);
  const webhookId = 'msg_bank_active_001';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = client.signStandardWebhook(webhookId, ts, bankBody);

  const resIgnored = await invokeWebhookPost(router, {
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': ts,
      'webhook-signature': sig,
    },
    rawBody: bankBody,
    parsedBody: bankPayload,
  });

  assert.equal(resIgnored.statusCode, 200);
  assert.equal(resIgnored.body.received, true);
  assert.equal(resIgnored.body.ignored, true);
  assert.equal(resIgnored.body.eventType, 'bank_account.status_updated');
  assert.equal(resIgnored.body.webhookId, webhookId);
  assert.equal(resIgnored.body.signatureScheme, 'standard-webhooks');
  assert.equal(processed.length, 0);

  // 2. Mismo evento con firma inválida -> 401 (nunca ignorar sin autenticar)
  const resBadSig = await invokeWebhookPost(router, {
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': ts,
      'webhook-signature': 'v1,invalidSignature==',
    },
    rawBody: bankBody,
    parsedBody: bankPayload,
  });
  assert.equal(resBadSig.statusCode, 401);

  // 3. Evento de pago QR válido -> 200 y procesado
  const qrPayload = {
    type: 'codi.qr.payment_received',
    codiQrId: '01HXYZQR1234567890ABCDEFGH',
    transactionId: '01HXYZTXN1234567890RSTUVWX',
    amount: 0.01,
    numRef: '1234567',
    datePaid: Math.floor(Date.now() / 1000),
  };
  const qrBody = JSON.stringify(qrPayload);
  const qrId = 'msg_qr_paid_001';
  const qrSig = client.signStandardWebhook(qrId, ts, qrBody);

  const resQr = await invokeWebhookPost(router, {
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': qrId,
      'webhook-timestamp': ts,
      'webhook-signature': qrSig,
    },
    rawBody: qrBody,
    parsedBody: qrPayload,
  });

  assert.equal(resQr.statusCode, 200);
  assert.equal(processed.length, 1);
  assert.equal(processed[0].charge_id, '01HXYZQR1234567890ABCDEFGH');
});
