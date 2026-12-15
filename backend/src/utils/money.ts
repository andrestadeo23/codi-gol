/**
 * Utilidades monetarias en centavos enteros (MXN) para eliminar errores de
 * punto flotante IEEE-754 (ej. 0.1 + 0.2 = 0.30000000000000004) en cobros CoDi.
 */

export function toCents(amount: number | string): number {
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) {
      throw new RangeError(`Monto numérico inválido: ${amount}`);
    }
    return Math.round((amount + Number.EPSILON) * 100);
  }

  const normalized = amount.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new RangeError(`Formato de monto decimal inválido: "${amount}"`);
  }

  const isNegative = normalized.startsWith('-');
  const unsigned = isNegative ? normalized.slice(1) : normalized;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(2, '0').slice(0, 2);
  const cents = Number.parseInt(wholePart, 10) * 100 + Number.parseInt(paddedFrac, 10);

  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Monto fuera de rango seguro: "${amount}"`);
  }
  return isNegative ? -cents : cents;
}

export function multiplyCents(unitPriceCents: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceCents) || !Number.isSafeInteger(quantity)) {
    throw new RangeError('unitPriceCents y quantity deben ser enteros seguros.');
  }
  const result = unitPriceCents * quantity;
  if (!Number.isSafeInteger(result)) {
    throw new RangeError('Overflow aritmético al calcular subtotal en centavos.');
  }
  return result;
}

export function sumCents(values: number[]): number {
  let total = 0;
  for (const val of values) {
    if (!Number.isSafeInteger(val)) {
      throw new RangeError(`Valor en centavos no entero: ${val}`);
    }
    total += val;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError('Overflow aritmético al sumar centavos.');
    }
  }
  return total;
}

export function centsToDecimalString(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Centavos inválidos: ${cents}`);
  }
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function centsToAmount(cents: number): number {
  return Number(centsToDecimalString(cents));
}

export function amountsMatchInCents(
  a: number | string,
  b: number | string
): boolean {
  try {
    return toCents(a) === toCents(b);
  } catch {
    return false;
  }
}
