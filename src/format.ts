type NumericLike = bigint | number | string | null | undefined;

export function truncateMiddle(value: string, left = 8, right = 6): string {
  if (value.length <= left + right + 3) {
    return value;
  }

  return `${value.slice(0, left)}...${value.slice(-right)}`;
}

export function asBigInt(value: NumericLike): bigint | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'bigint') {
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }

    return BigInt(Math.trunc(value));
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

export function bigIntToDecimalString(
  value: bigint,
  decimals = 18,
  fractionDigits = 6,
): string {
  const negative = value < 0n;
  const absolute = negative ? value * -1n : value;

  if (decimals <= 0) {
    return `${negative ? '-' : ''}${absolute.toString()}`;
  }

  const base = 10n ** BigInt(decimals);
  const whole = absolute / base;
  const fraction = absolute % base;

  if (fraction === 0n || fractionDigits === 0) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }

  const paddedFraction = fraction.toString().padStart(decimals, '0');
  const trimmedFraction = paddedFraction.slice(0, fractionDigits).replace(/0+$/, '');

  if (!trimmedFraction) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }

  return `${negative ? '-' : ''}${whole.toString()}.${trimmedFraction}`;
}

export function parseMetricValue(value: NumericLike, decimals = 0): number {
  if (value === null || value === undefined) {
    return 0;
  }

  if (typeof value === 'number') {
    return value;
  }

  const bigintValue = asBigInt(value);
  if (bigintValue !== null) {
    return Number.parseFloat(bigIntToDecimalString(bigintValue, decimals, 10));
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

export function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(value);
}

export function safeJsonStringify(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, currentValue) =>
      typeof currentValue === 'bigint' ? currentValue.toString() : currentValue,
    2,
  );
}
