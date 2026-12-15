# ⚽ CoDi Gol — Boletos Digitales y Pedidos Express en Estadio con CoDi vía Pey

> **Tagline:** Compra tus boletos, entra sin filas y pide tus alimentos y bebidas directo desde tu asiento pagando al instante con CoDi vía Pey, sin comisiones de tarjeta ni cobros duplicados.

---

## 🎯 Contexto para el Asistente / Agente de Código (Antigravity IDE)

Este repositorio implementa **CoDi Gol**, un MVP de hackathon para pagos inmediatos en eventos deportivos utilizando **CoDi a través de la API de Pey**.

**Instrucciones clave para generación de código:**

1. Mantener un **motor transaccional unificado**: tanto los boletos de acceso (`TICKET`) como los pedidos de alimentos y bebidas (`CONCESSION`) usan exactamente el mismo flujo de estado (`PENDING_PAYMENT` -> `PAID` -> `REDEEMED` | `EXPIRED`).
2. Implementar **idempotencia estricta de extremo a extremo** (`Idempotency-Key` en cliente/API + locks atómicos en caché + índice único en webhooks de Pey) para garantizar **cero cobros duplicados** bajo picos de tráfico o pérdida de señal.
3. Priorizar resiliencia ante baja conectividad en estadio (**Cache-First** en catálogo y almacenamiento local de tokens QR firmados criptográficamente).
4. Incluir un **simulador de Webhook de Pey** en modo desarrollo/demo para poder probar pagos aprobados, rechazados y reenvíos duplicados sin depender de aprobaciones bancarias manuales en vivo.

---

## 🏗️ Arquitectura del Sistema

```text
[App Aficionado (PWA / React)]
       │
       ├── 1. GET /catalog (Cache-First: LocalStorage + Redis)
       ├── 2. POST /orders (Header: Idempotency-Key: <UUIDv4>)
       │          │
       │          ▼
       │   [Backend API] ──► [Redis: Lock idemp:{key}]
       │          │
       │          ├──► Crea Order (PENDING_PAYMENT) en PostgreSQL
       │          └──► Llama API de Pey -> Genera Cobro CoDi (QR / Push)
       │
       ├── 3. Webhook POST /webhooks/pey (Idempotente por pey_event_id / folio)
       │          │
       │          ├──► Valida firma/autenticación de Pey
       │          ├──► Transacción atómica -> Order pasa a PAID
       │          └──► Firma Token de Redención (JWT / HMAC-SHA256)
       │
       └── 4. GET /orders/:id/pass -> Guarda QR firmado en caché offline
                  │
                  ▼
[App Staff / Escáner] ──► POST /redeem (Update atómico: PAID -> REDEEMED)
```

---

## 🛡️ Pilares Técnicos (Anti-Duplicados y Resiliencia)

### 1. Idempotencia en 4 Capas

- **Capa Cliente:** El frontend genera un `UUID v4` por intención de compra y lo envía en el header `Idempotency-Key`. Si hay timeout o doble clic en medio tiempo, reintenta con la **misma llave**.
- **Capa Caché (Redis):** Al recibir `POST /orders`, se ejecuta `SET idemp:{key} PROCESSING NX EX 300`. Si ya existe en progreso, responde `409 Conflict`; si ya terminó, retorna la respuesta original cacheada sin volver a invocar la API de Pey.
- **Capa Webhook Pey:** Registro de notificaciones entrantes en tabla `payment_events` con restricción `UNIQUE(provider_event_id)` (`INSERT ... ON CONFLICT DO NOTHING`). Si Pey reenvía un webhook, se ignora de forma segura tras responder `200 OK`.
- **Capa Redención (Puerta / Barra):** Cambio de estado atómico en base de datos:
  ```sql
  UPDATE orders
  SET status = 'REDEEMED', redeemed_at = NOW()
  WHERE id = $1 AND status = 'PAID'
  RETURNING id;
  ```
  Si `rowCount === 0`, el QR ya fue utilizado o no está pagado y se rechaza al instante.

### 2. Caching para Saturación de Red en Estadio

- **Catálogo (Partidos, Zonas, Menú de Bebidas/Comida):** Servido desde Redis con invalidación por evento y cacheado en el cliente para navegación instantánea.
- **Pase Digital Offline-Ready:** Una vez confirmada la orden como `PAID`, el token QR firmado (`order_id`, `type`, `items_summary`, `nonce`, `exp`) se persiste localmente en el dispositivo del usuario para mostrarse en el túnel o barra incluso en modo avión / sin datos.

---

## 🗄️ Modelo de Datos Base (PostgreSQL)

```sql
CREATE TABLE orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key VARCHAR(64) UNIQUE NOT NULL,
    order_type VARCHAR(20) NOT NULL CHECK (order_type IN ('TICKET', 'CONCESSION')),
    customer_name VARCHAR(120) NOT NULL,
    items JSONB NOT NULL,
    total_amount NUMERIC(10, 2) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING_PAYMENT'
        CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'REDEEMED', 'EXPIRED', 'FAILED')),
    pey_charge_id VARCHAR(120) UNIQUE,
    codi_payload TEXT,
    redemption_token TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ,
    redeemed_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE payment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_event_id VARCHAR(120) UNIQUE NOT NULL,
    pey_charge_id VARCHAR(120) NOT NULL,
    event_type VARCHAR(50) NOT NULL,
    raw_payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 🔌 Contratos de API (Endpoints Core)

| Método | Endpoint                           | Descripción                                        | Notas Clave                            |
| :----- | :--------------------------------- | :------------------------------------------------- | :------------------------------------- |
| `GET`  | `/api/v1/catalog`                  | Lista partidos/boletos y menú de alimentos/bebidas | Cacheado en Redis + ETag/Cache-Control |
| `POST` | `/api/v1/orders`                   | Crea orden y solicita cobro CoDi en Pey            | Requiere header `Idempotency-Key`      |
| `GET`  | `/api/v1/orders/:id`               | Consulta estado de pago y obtiene token QR         | Usado para polling/reconciliación      |
| `POST` | `/api/v1/webhooks/pey`             | Recibe confirmación de pago CoDi desde Pey         | Idempotente + firma token QR           |
| `POST` | `/api/v1/dev/simulate-pey-webhook` | Simula pago aprobado o reenvío duplicado           | Solo habilitado fuera de producción    |
| `POST` | `/api/v1/redeem`                   | Valida y quema el QR en acceso o barra             | Operación atómica de un solo uso       |

---

## ⚙️ Variables de Entorno (`.env.example`)

```env
PORT=3000
NODE_ENV=development

# Base de datos y Caché
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/codigol
REDIS_URL=redis://localhost:6379

# Seguridad de Tokens QR
QR_SIGNING_SECRET=cambia_este_secreto_hmac_256

# Integración API de Pey (CoDi)
PEY_API_BASE_URL=[https://api.sandbox.pey.mx/v1](https://api.sandbox.pey.mx/v1)
PEY_API_KEY=tu_api_key_de_pey
PEY_WEBHOOK_SECRET=tu_secreto_webhook_pey
ORDER_EXPIRATION_SECONDS=300
```

---

## 🎬 Flujo de Demo para el Jurado (End-to-End)

1. **Compra de Boleto Digital:** El usuario selecciona partido y sección, genera su cobro CoDi vía Pey, aprueba el pago y recibe su boleto con QR guardado en caché local.
2. **Prueba de Idempotencia (Medio Tiempo):** El usuario pide 2 bebidas + snack; se demuestra que reenviar la petición con la misma `Idempotency-Key` devuelve la misma orden/QR de Pey sin duplicar cobros.
3. **Resiliencia Offline:** Se activa modo avión / sin red en el navegador del usuario y el pase QR sigue accesible al instante desde caché local.
4. **Validación Atómica (Staff):** El escáner valida el QR (`PAID` -> `REDEEMED`) y bloquea cualquier segundo intento de escaneo (`409 Already Redeemed`).
