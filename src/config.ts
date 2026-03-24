export type ServiceName = 'router' | 'tokens' | 'superposition';

export interface ServiceConfig {
  baseUrl: string;
  defaultHeaders: Record<string, string>;
}

export interface AppConfig {
  defaultChainId: number;
  defaultAppId: string;
  requestTimeoutMs: number;
  allowMutations: boolean;
  transport: 'stdio' | 'http';
  host: string;
  port: number;
  publicBaseUrl: string | null;
  routerApiKey: string | null;
  superpositionJwt: string | null;
  origin: string;
  referer: string;
  sourceTag: string;
  services: Record<ServiceName, ServiceConfig>;
}

const DEFAULT_APP_ID = '87378747-4d18-47e4-8835-f21fa069a533';

function parseBoolean(value: string | undefined, fallback = false): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseHeadersEnv(name: string): Record<string, string> {
  const raw = process.env[name];
  if (!raw) {
    return {};
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('must be a JSON object');
    }

    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, String(value)]),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${name}: ${message}`);
  }
}

function normalizeBaseUrl(value: string | undefined): string {
  return value?.replace(/\/+$/, '') ?? '';
}

function normalizeTransport(value: string | undefined): 'stdio' | 'http' {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'http' ? 'http' : 'stdio';
}

export function loadConfig(): AppConfig {
  return {
    defaultChainId: parseNumber(process.env.BARTERSWAP_CHAIN_ID, 1),
    defaultAppId: process.env.BARTERSWAP_APP_ID ?? DEFAULT_APP_ID,
    requestTimeoutMs: parseNumber(process.env.BARTERSWAP_REQUEST_TIMEOUT_MS, 30000),
    allowMutations: parseBoolean(process.env.BARTERSWAP_ALLOW_MUTATIONS, false),
    transport: normalizeTransport(process.env.BARTERSWAP_TRANSPORT),
    host: process.env.HOST ?? process.env.BARTERSWAP_HOST ?? '0.0.0.0',
    port: parseNumber(process.env.PORT ?? process.env.BARTERSWAP_PORT, 3000),
    publicBaseUrl: process.env.BARTERSWAP_PUBLIC_BASE_URL ?? null,
    routerApiKey: process.env.BARTERSWAP_ROUTER_API_KEY ?? null,
    superpositionJwt: process.env.BARTERSWAP_SUPERPOSITION_JWT ?? null,
    origin: process.env.BARTERSWAP_ORIGIN ?? 'https://app.barterswap.xyz',
    referer: process.env.BARTERSWAP_REFERER ?? 'https://app.barterswap.xyz/',
    sourceTag: process.env.BARTERSWAP_SOURCE_TAG ?? 'ui',
    services: {
      router: {
        baseUrl: normalizeBaseUrl(
          process.env.BARTERSWAP_ROUTER_BASE_URL ?? 'https://s.barterswap.xyz',
        ),
        defaultHeaders: parseHeadersEnv('BARTERSWAP_ROUTER_HEADERS_JSON'),
      },
      tokens: {
        baseUrl: normalizeBaseUrl(
          process.env.BARTERSWAP_TOKENS_API_BASE_URL ?? 'https://tokens.barterswap.xyz',
        ),
        defaultHeaders: parseHeadersEnv('BARTERSWAP_TOKENS_HEADERS_JSON'),
      },
      superposition: {
        baseUrl: normalizeBaseUrl(
          process.env.BARTERSWAP_SUPERPOSITION_BASE_URL ??
            process.env.BARTERSWAP_SUPERPOSITION_WALLET_API_BASE_URL ??
            'https://superposition.barterswap.xyz',
        ),
        defaultHeaders: parseHeadersEnv('BARTERSWAP_SUPERPOSITION_HEADERS_JSON'),
      },
    },
  };
}
