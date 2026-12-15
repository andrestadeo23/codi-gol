import assert from 'node:assert/strict';
import test from 'node:test';
import { PeyClient } from './peyClient.js';
import { signRedemptionToken, verifyRedemptionToken } from './tokenService.js';

test('PeyClient genera cobro CoDi en modo mock y valida firmas Standard Webhooks (whsec_...)', async () => {
  const whsec = `whsec_${Buffer.from('pey_super_secret_webhook_key_32b').toString('base64')}`;
  const client = new PeyClient({
    mockMode: true,
    webhookSecret: whsec,
  });

  const charge = await client.createCodiCharge({
    orderId: '550e8400-e29b-41d4-a716-446655440099',
    idempotencyKey: '550e8400-e29b-41d4-a716-446655440088',
    amount: 0.01,
    concept: 'Prueba Real CoDi Pey 0.01',
    customerName: 'Tadeo Aficionado',
    orderType: 'CONCESSION',
    expiresInSeconds: 300,
  });

  assert.equal(charge.mode, 'mock');
  assert.equal(charge.status, 'PENDING_PAYMENT');
  assert.ok(charge.peyChargeId.startsWith('pey_qr_'));
  assert.match(charge.folioCodi, /^\d{7}$/);
  const parsedQr = JSON.parse(charge.codiPayload) as { ic: { AMO: number } };
  assert.equal(parsedQr.ic.AMO, 0.01);

  // Prueba Standard Webhooks oficial de Pey
  const rawPayload = JSON.stringify({
    type: 'codi.qr.payment_received',
    codiQrId: charge.peyChargeId,
    transactionId: '01HXYZTXN1234567890RSTUVWX',
    amount: 0.01,
    numRef: charge.folioCodi,
    datePaid: Math.floor(Date.now() / 1000),
  });
  const webhookId = 'msg_01HXYZ1234567890';
  const webhookTimestamp = String(Math.floor(Date.now() / 1000));
  const validSig = client.signStandardWebhook(
    webhookId,
    webhookTimestamp,
    rawPayload
  );

  assert.ok(validSig.startsWith('v1,'));

  // Firma válida (incluso con múltiples firmas por rotación de secreto)
  const verified = client.verifyStandardWebhook(rawPayload, {
    webhookId,
    webhookTimestamp,
    webhookSignature: `v1,invalidSig== ${validSig}`,
  });
  assert.equal(verified.valid, true);
  assert.equal(verified.scheme, 'standard-webhooks');

  // Cuerpo alterado debe fallar
  const tampered = client.verifyStandardWebhook(`${rawPayload} `, {
    webhookId,
    webhookTimestamp,
    webhookSignature: validSig,
  });
  assert.equal(tampered.valid, false);

  // Timestamp viejo (> 5 min) debe rechazarse (anti-replay)
  const staleTs = String(Math.floor(Date.now() / 1000) - 999);
  const staleSig = client.signStandardWebhook(webhookId, staleTs, rawPayload);
  const stale = client.verifyStandardWebhook(rawPayload, {
    webhookId,
    webhookTimestamp: staleTs,
    webhookSignature: staleSig,
  });
  assert.equal(stale.valid, false);
  assert.equal(stale.reason, 'STALE_WEBHOOK_TIMESTAMP');
});

test('tokenService firma y verifica tokens QR offline y detecta alteraciones o expiración', () => {
  const secret = 'test_qr_secret_hmac_256';
  const token = signRedemptionToken(
    {
      orderId: '550e8400-e29b-41d4-a716-446655440010',
      orderType: 'TICKET',
      customerName: 'Ana Martínez',
      itemsSummary: '1x Platea Baja — México vs Colombia',
      ttlSeconds: 3600,
    },
    secret
  );

  const ok = verifyRedemptionToken(token, secret);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload?.order_id, '550e8400-e29b-41d4-a716-446655440010');
  assert.equal(ok.payload?.type, 'TICKET');

  // Token alterado
  const tampered = `${token.slice(0, -4)}AAAA`;
  const bad = verifyRedemptionToken(tampered, secret);
  assert.equal(bad.valid, false);
  assert.equal(bad.reason, 'INVALID_SIGNATURE');

  // Token expirado
  const expiredToken = signRedemptionToken(
    {
      orderId: '550e8400-e29b-41d4-a716-446655440011',
      orderType: 'CONCESSION',
      customerName: 'Luis Pérez',
      itemsSummary: '2x Cerveza Doble',
      ttlSeconds: -10,
    },
    secret
  );
  const expired = verifyRedemptionToken(expiredToken, secret);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'TOKEN_EXPIRED');
});
