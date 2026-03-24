import { randomUUID } from 'node:crypto';

import { encodeFunctionData, erc20Abi } from 'viem';

import { ChainInfo, resolveChain } from './chains.js';
import { AppConfig, ServiceName } from './config.js';
import { formatCount, formatUsd, parseMetricValue, truncateMiddle } from './format.js';
import { HttpRequestError, requestApi } from './http.js';

type HexSeriesPoint = [string, string | number];
type Target = 'all' | string;

interface ApiRequestInput {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  timeoutMs?: number;
  headers?: Record<string, string | undefined>;
}

interface AssetCatalogEntry {
  address: string;
  symbol: string;
  decimals: number;
  estimatedPriceUsd: number;
  liquidityAmount: number;
  liquidityUsd: number;
  volumeAmount: number;
  volumeUsd: number;
}

export interface WalletTransaction {
  chainId: number;
  to: string;
  data: string;
  value: string;
  gasLimit?: string | null;
}

export interface StatisticsReport {
  total_liquidity_usd: string;
  total_liquidity_usd_changes: HexSeriesPoint[];
  total_volume_usd: string;
  total_volume_usd_changes: HexSeriesPoint[];
  total_fees_usd: string;
  total_fees_usd_changes: HexSeriesPoint[];
  unique_wallets: number;
  unique_wallets_changes: HexSeriesPoint[];
  total_superpositions: number;
  total_superpositions_changes: HexSeriesPoint[];
  total_transactions: number;
  total_transactions_changes: HexSeriesPoint[];
  liquidity_by_assest: AssetMetric[];
  volume_by_assest: AssetMetric[];
  recent_transactions: ReportTransaction[];
}

export interface AssetMetric {
  address: string;
  symbol: string;
  decimal: number;
  value: string;
  value_usd: string;
  daily_values?: HexSeriesPoint[];
}

export interface PositionRecord {
  id: string;
  chain_id: number;
  wallet: string;
  vault: string;
  tokens: string[];
  balances: string[];
  available_balances: string[];
  volume: number;
  usages: number;
  status: string;
  deadline: string | null;
  model_name: string;
  fee_name: string;
  pricer_name: string;
}

export interface TransactionRecord {
  created_at: number;
  block_number: number;
  tx_hash: string;
  maker: string;
  taker_asset: string;
  maker_asset: string;
  taker_amount: string;
  maker_amount: string;
  taker_amount_usd: number;
  maker_amount_usd: number;
  taker_balance: string;
  maker_balance: string;
}

export interface ReportTransaction {
  created_at: string;
  block_number: number;
  tx_hash: string;
  base_token: string;
  quote_token: string;
  base_amount: string;
  quote_amount: string;
  base_amount_usd: number;
  quote_amount_usd: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeAddress(value: string): `0x${string}` {
  return value as `0x${string}`;
}

function baseHeaders(config: AppConfig): Record<string, string> {
  return {
    'content-type': 'application/json',
    origin: config.origin,
    referer: config.referer,
    'x-request-id': randomUUID(),
    'x-source': config.sourceTag,
    'x-from': config.sourceTag,
  };
}

function buildRouterService(config: AppConfig, chain: ChainInfo) {
  return {
    baseUrl: `https://api2.${chain.routerSubdomain}.barterswap.xyz`,
    defaultHeaders: {
      ...baseHeaders(config),
      ...(config.routerApiKey
        ? { authorization: `Bearer ${config.routerApiKey}` }
        : {}),
      ...config.services.router.defaultHeaders,
    },
  };
}

function buildTokensService(config: AppConfig) {
  return {
    baseUrl: config.services.tokens.baseUrl,
    defaultHeaders: {
      ...baseHeaders(config),
      ...(config.routerApiKey
        ? { authorization: `Bearer ${config.routerApiKey}` }
        : {}),
      ...config.services.tokens.defaultHeaders,
    },
  };
}

function buildSuperpositionService(
  config: AppConfig,
  walletAddress?: string,
  jwt?: string | null,
) {
  return {
    baseUrl: config.services.superposition.baseUrl,
    defaultHeaders: {
      ...baseHeaders(config),
      ...(walletAddress ? { 'x-wallet-address': walletAddress } : {}),
      ...(jwt ?? config.superpositionJwt
        ? { authorization: `Bearer ${jwt ?? config.superpositionJwt}` }
        : {}),
      ...config.services.superposition.defaultHeaders,
    },
  };
}

async function requestService(
  service: { baseUrl: string; defaultHeaders: Record<string, string> },
  options: ApiRequestInput,
) {
  return requestApi(service, options);
}

function deepFindFirstString(
  input: unknown,
  candidateKeys: string[],
): string | null {
  const seen = new Set<unknown>();
  const queue: unknown[] = [input];
  const lowerKeys = new Set(candidateKeys.map((key) => key.toLowerCase()));

  while (queue.length > 0) {
    const current = queue.shift();
    if (!isRecord(current) || seen.has(current)) {
      continue;
    }

    seen.add(current);

    for (const [key, value] of Object.entries(current)) {
      if (lowerKeys.has(key.toLowerCase()) && typeof value === 'string' && value) {
        return value;
      }

      if (Array.isArray(value)) {
        queue.push(...value);
      } else if (isRecord(value)) {
        queue.push(value);
      }
    }
  }

  return null;
}

function deepCollectMatchingRecords(
  input: unknown,
  predicate: (value: Record<string, unknown>) => boolean,
): Record<string, unknown>[] {
  const seen = new Set<unknown>();
  const queue: unknown[] = [input];
  const matches: Record<string, unknown>[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!isRecord(current) || seen.has(current)) {
      continue;
    }

    seen.add(current);
    if (predicate(current)) {
      matches.push(current);
    }

    for (const value of Object.values(current)) {
      if (Array.isArray(value)) {
        queue.push(...value);
      } else if (isRecord(value)) {
        queue.push(value);
      }
    }
  }

  return matches;
}

function findFirstNumberishField(input: unknown, fieldNames: string[]): string | null {
  const lower = new Set(fieldNames.map((field) => field.toLowerCase()));
  const matches = deepCollectMatchingRecords(input, () => true);

  for (const item of matches) {
    for (const [key, value] of Object.entries(item)) {
      if (!lower.has(key.toLowerCase())) {
        continue;
      }

      if (typeof value === 'string' || typeof value === 'number') {
        return String(value);
      }
    }
  }

  return null;
}

function calculateMinReturn(expectedOutput: string, slippageBps: number): string {
  const expected = BigInt(expectedOutput.trim());
  const clamped = Math.max(0, Math.min(slippageBps, 10_000));
  return ((expected * BigInt(10_000 - clamped)) / 10_000n).toString();
}

function buildApproveTransaction(
  chainId: number,
  token: string,
  spender: string,
  amount: string,
): WalletTransaction {
  return {
    chainId,
    to: token,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [normalizeAddress(spender), BigInt(amount)],
    }),
    value: '0x0',
    gasLimit: null,
  };
}

function asWalletTransaction(
  chainId: number,
  raw: unknown,
): WalletTransaction | null {
  if (!isRecord(raw)) {
    return null;
  }

  const to = typeof raw.to === 'string' ? raw.to : null;
  const data = typeof raw.data === 'string' ? raw.data : null;
  if (!to || !data) {
    return null;
  }

  return {
    chainId,
    to,
    data,
    value: typeof raw.value === 'string' ? raw.value : '0x0',
    gasLimit:
      typeof raw.gasLimit === 'string'
        ? raw.gasLimit
        : typeof raw.gas === 'string'
          ? raw.gas
          : null,
  };
}

export async function fetchChainTokens(config: AppConfig, chainId: number) {
  const response = await requestService(buildTokensService(config), {
    method: 'GET',
    path: `/${chainId}/tokens/supported`,
    timeoutMs: config.requestTimeoutMs,
  });

  return response.data;
}

export async function fetchRouterEnv(config: AppConfig, chainInput: string | number) {
  const chain = resolveChain(chainInput);
  const response = await requestService(buildRouterService(config, chain), {
    method: 'GET',
    path: '/env',
    timeoutMs: config.requestTimeoutMs,
  });

  return { chain, env: response.data };
}

export async function fetchSwapRoute(
  config: AppConfig,
  options: {
    chain: string | number;
    source: string;
    target: string;
    sellAmount: string;
    typeFilters?: string[];
  },
) {
  const chain = resolveChain(options.chain);
  const response = await requestService(buildRouterService(config, chain), {
    method: 'POST',
    path: '/route',
    body: {
      source: options.source,
      target: options.target,
      sellAmount: options.sellAmount,
      ...(options.typeFilters?.length ? { typeFilters: options.typeFilters } : {}),
    },
    timeoutMs: config.requestTimeoutMs,
  });

  return { chain, route: response.data };
}

export async function prepareSwapTransaction(
  config: AppConfig,
  options: {
    chain: string | number;
    source: string;
    target: string;
    sellAmount: string;
    recipient: string;
    origin: string;
    slippageBps?: number;
    minReturn?: string;
    deadline?: string;
    sourceFee?: Record<string, unknown>;
    typeFilters?: string[];
  },
) {
  const chain = resolveChain(options.chain);
  const [{ env }, { route }] = await Promise.all([
    fetchRouterEnv(config, chain.chainId),
    fetchSwapRoute(config, {
      chain: chain.chainId,
      source: options.source,
      target: options.target,
      sellAmount: options.sellAmount,
      typeFilters: options.typeFilters,
    }),
  ]);

  const expectedOutput =
    findFirstNumberishField(route, ['buyAmount', 'returnAmount', 'targetAmount', 'amountOut']) ??
    null;
  const minReturn =
    options.minReturn ??
    (expectedOutput ? calculateMinReturn(expectedOutput, options.slippageBps ?? 100) : null);

  if (!minReturn) {
    throw new Error(
      'Could not infer minReturn from route response. Provide minReturn explicitly.',
    );
  }

  const deadline = options.deadline ?? String(Date.now() + 20 * 60 * 1000);
  const swapResponse = await requestService(buildRouterService(config, chain), {
    method: 'POST',
    path: '/swap',
    body: {
      source: options.source,
      target: options.target,
      sellAmount: options.sellAmount,
      recipient: options.recipient,
      origin: options.origin,
      minReturn,
      deadline,
      ...(options.sourceFee ? { sourceFee: options.sourceFee } : {}),
      ...(options.typeFilters?.length ? { typeFilters: options.typeFilters } : {}),
    },
    timeoutMs: config.requestTimeoutMs,
  });

  const facadeOrSpender =
    deepFindFirstString(env, [
      'facade',
      'facadeAddress',
      'spender',
      'router',
      'approvalContract',
      'executor',
    ]) ?? null;

  const approvalTransaction =
    facadeOrSpender &&
    options.source.toLowerCase() !== '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
      ? buildApproveTransaction(chain.chainId, options.source, facadeOrSpender, options.sellAmount)
      : null;

  return {
    chain,
    route,
    routerEnv: env,
    expectedOutput,
    minReturn,
    deadline,
    spender: facadeOrSpender,
    approval: approvalTransaction
      ? {
          required: true,
          token: options.source,
          spender: facadeOrSpender,
          amount: options.sellAmount,
          transaction: approvalTransaction,
        }
      : { required: false },
    swapTransaction: asWalletTransaction(chain.chainId, swapResponse.data),
    rawSwapResponse: swapResponse.data,
    instructions: [
      approvalTransaction
        ? `1. Submit ERC-20 approve for spender ${truncateMiddle(facadeOrSpender ?? '')}.`
        : '1. No explicit ERC-20 approve transaction was generated.',
      '2. Submit the swap transaction returned by the router.',
      `3. This route is prepared for chain ${chain.chainId}.`,
    ],
  };
}

export async function fetchSuperpositionAuthChallenge(config: AppConfig) {
  const response = await requestService(buildSuperpositionService(config), {
    method: 'GET',
    path: '/auth/challenge',
    timeoutMs: config.requestTimeoutMs,
  });

  return response.data;
}

export async function exchangeSuperpositionToken(
  config: AppConfig,
  options: {
    walletAddress: string;
    signature: string;
    message: string;
  },
) {
  const response = await requestService(
    buildSuperpositionService(config, options.walletAddress),
    {
      method: 'POST',
      path: '/auth/token',
      body: {
        signature: options.signature,
        message: options.message,
      },
      timeoutMs: config.requestTimeoutMs,
    },
  );

  return response.data;
}

export async function checkSuperpositionToken(
  config: AppConfig,
  options: {
    walletAddress: string;
    jwt?: string;
  },
) {
  const response = await requestService(
    buildSuperpositionService(config, options.walletAddress, options.jwt ?? null),
    {
      method: 'POST',
      path: '/auth/check',
      body: {},
      timeoutMs: config.requestTimeoutMs,
    },
  );

  return response.data;
}

export async function fetchSuperpositionEnv(
  config: AppConfig,
  options: {
    chain: string | number;
    walletAddress: string;
    jwt?: string;
  },
) {
  const chain = resolveChain(options.chain);
  const response = await requestService(
    buildSuperpositionService(config, options.walletAddress, options.jwt ?? null),
    {
      method: 'GET',
      path: `/${chain.chainId}/env`,
      timeoutMs: config.requestTimeoutMs,
    },
  );

  return { chain, env: response.data };
}

export async function prepareSuperpositionCreation(
  config: AppConfig,
  options: {
    chain: string | number;
    walletAddress: string;
    model: Record<string, unknown>;
    deadline?: string;
    jwt?: string;
    includeEnv?: boolean;
  },
) {
  const chain = resolveChain(options.chain);
  const authJwt = options.jwt ?? config.superpositionJwt ?? null;
  let env: unknown = null;
  let envError: Record<string, unknown> | null = null;

  if (options.includeEnv !== false && authJwt) {
    try {
      env = (
        await fetchSuperpositionEnv(config, {
          chain: chain.chainId,
          walletAddress: options.walletAddress,
          jwt: authJwt,
        })
      ).env;
    } catch (error) {
      envError = formatApiError(error);
    }
  }

  return {
    chain,
    auth: {
      requiresJwt: true,
      walletHeader: 'x-wallet-address',
      challengeEndpoint: '/auth/challenge',
      tokenEndpoint: '/auth/token',
      checkEndpoint: '/auth/check',
      hasConfiguredJwt: !!config.superpositionJwt,
      providedJwt: !!options.jwt,
    },
    requestTemplate: {
      method: 'POST',
      path: `/${chain.chainId}/positions`,
      headers: {
        authorization: authJwt ? 'Bearer <resolved>' : 'Bearer <required>',
        'x-wallet-address': options.walletAddress,
      },
      body: {
        model: options.model,
        ...(options.deadline ? { deadline: options.deadline } : {}),
      },
    },
    environment: env,
    environmentError: envError,
    approvalHints: deepCollectMatchingRecords(
      env,
      (item) =>
        ('token' in item || 'address' in item) &&
        ('spender' in item || 'vault' in item || 'limit' in item || 'max' in item),
    ).slice(0, 20),
    instructions: [
      '1. Request /auth/challenge to get a SIWE nonce.',
      '2. Ask the wallet to sign the SIWE message.',
      '3. Exchange the SIWE signature for a JWT via /auth/token.',
      '4. Optionally inspect /{chainId}/env for vaults, limits, and strategies.',
      '5. Send POST /{chainId}/positions with Authorization and x-wallet-address.',
    ],
  };
}

export async function createSuperpositionPosition(
  config: AppConfig,
  options: {
    chain: string | number;
    walletAddress: string;
    model: Record<string, unknown>;
    deadline?: string;
    jwt?: string;
  },
) {
  const chain = resolveChain(options.chain);
  const response = await requestService(
    buildSuperpositionService(config, options.walletAddress, options.jwt ?? null),
    {
      method: 'POST',
      path: `/${chain.chainId}/positions`,
      body: {
        model: options.model,
        ...(options.deadline ? { deadline: options.deadline } : {}),
      },
      timeoutMs: config.requestTimeoutMs,
    },
  );

  return response.data;
}

export async function fetchSuperpositionReport(
  config: AppConfig,
  chainId = config.defaultChainId,
): Promise<StatisticsReport> {
  const response = await requestService(buildSuperpositionService(config), {
    method: 'GET',
    path: `/${chainId}/statistics/report`,
    timeoutMs: config.requestTimeoutMs,
  });

  return response.data as StatisticsReport;
}

export async function fetchSuperpositionPositions(
  config: AppConfig,
  target: Target,
  appId = config.defaultAppId,
  chainId = config.defaultChainId,
): Promise<PositionRecord[]> {
  const response = await requestService(buildSuperpositionService(config), {
    method: 'GET',
    path: `/${chainId}/positions/${appId}/${target}`,
    timeoutMs: config.requestTimeoutMs,
  });

  const payload = response.data as { positions: PositionRecord[] };
  return payload.positions ?? [];
}

export async function fetchSuperpositionTransactions(
  config: AppConfig,
  target: Target,
  appId = config.defaultAppId,
  chainId = config.defaultChainId,
): Promise<TransactionRecord[]> {
  const response = await requestService(buildSuperpositionService(config), {
    method: 'GET',
    path: `/${chainId}/transactions/${appId}/${target}`,
    timeoutMs: config.requestTimeoutMs,
  });

  const payload = response.data as { transactions: TransactionRecord[] };
  return payload.transactions ?? [];
}

export async function fetchRouterTransactions(config: AppConfig): Promise<unknown> {
  const response = await requestService(config.services.router, {
    method: 'GET',
    path: '/transactions',
    timeoutMs: config.requestTimeoutMs,
  });

  return response.data;
}

function buildAssetCatalog(report: StatisticsReport): Map<string, AssetCatalogEntry> {
  const catalog = new Map<string, AssetCatalogEntry>();

  const ensureEntry = (asset: AssetMetric): AssetCatalogEntry => {
    const key = asset.address.toLowerCase();
    const existing = catalog.get(key);
    if (existing) {
      return existing;
    }

    const tokenAmount = parseMetricValue(asset.value, asset.decimal);
    const usdValue = parseMetricValue(asset.value_usd, 18);
    const estimatedPriceUsd = tokenAmount > 0 ? usdValue / tokenAmount : 0;
    const created: AssetCatalogEntry = {
      address: asset.address.toLowerCase(),
      symbol: asset.symbol,
      decimals: asset.decimal,
      estimatedPriceUsd,
      liquidityAmount: 0,
      liquidityUsd: 0,
      volumeAmount: 0,
      volumeUsd: 0,
    };
    catalog.set(key, created);
    return created;
  };

  for (const asset of report.liquidity_by_assest ?? []) {
    const entry = ensureEntry(asset);
    entry.liquidityAmount = parseMetricValue(asset.value, asset.decimal);
    entry.liquidityUsd = parseMetricValue(asset.value_usd, 18);
    if (entry.estimatedPriceUsd === 0 && entry.liquidityAmount > 0) {
      entry.estimatedPriceUsd = entry.liquidityUsd / entry.liquidityAmount;
    }
  }

  for (const asset of report.volume_by_assest ?? []) {
    const entry = ensureEntry(asset);
    entry.volumeAmount = parseMetricValue(asset.value, asset.decimal);
    entry.volumeUsd = parseMetricValue(asset.value_usd, 18);
    if (entry.estimatedPriceUsd === 0 && entry.volumeAmount > 0) {
      entry.estimatedPriceUsd = entry.volumeUsd / entry.volumeAmount;
    }
  }

  return catalog;
}

function computeChange(
  points: HexSeriesPoint[] | undefined,
  decimals: number,
  lookbackHours: number,
): { current: number; baseline: number; delta: number; pct: number | null } | null {
  if (!points || points.length < 2) {
    return null;
  }

  const normalized = points
    .map(([timestamp, value]) => ({
      timeMs: Date.parse(timestamp),
      value: parseMetricValue(value, decimals),
    }))
    .filter((item) => Number.isFinite(item.timeMs))
    .sort((left, right) => right.timeMs - left.timeMs);

  if (normalized.length < 2) {
    return null;
  }

  const current = normalized[0];
  const targetTime = current.timeMs - lookbackHours * 60 * 60 * 1000;
  const baseline =
    normalized.find((point) => point.timeMs <= targetTime) ?? normalized[normalized.length - 1];

  const delta = current.value - baseline.value;
  const pct = baseline.value !== 0 ? (delta / baseline.value) * 100 : null;

  return { current: current.value, baseline: baseline.value, delta, pct };
}

function trimSeries(
  points: HexSeriesPoint[] | undefined,
  decimals: number,
  limit: number,
): Array<{ timestamp: string; value: number }> {
  if (!points?.length) {
    return [];
  }

  return points.slice(0, limit).map(([timestamp, value]) => ({
    timestamp,
    value: parseMetricValue(value, decimals),
  }));
}

function summarizeTrend(
  label: string,
  delta: number,
  pct: number | null,
  formatter: (value: number) => string,
): string {
  const prefix = delta > 0 ? '+' : '';
  const pctText = pct === null ? 'n/a' : `${prefix}${pct.toFixed(2)}%`;
  return `- ${label}: ${prefix}${formatter(delta)} (${pctText})`;
}

function normalizeTokenSymbol(address: string, catalog: Map<string, AssetCatalogEntry>): string {
  return catalog.get(address.toLowerCase())?.symbol ?? truncateMiddle(address);
}

export function buildStatisticsSummary(
  report: StatisticsReport,
  options: { includeHistory: boolean; historyPoints: number; recentTransactionLimit: number },
) {
  const catalog = buildAssetCatalog(report);
  const liquidityNow = parseMetricValue(report.total_liquidity_usd, 18);
  const volumeNow = parseMetricValue(report.total_volume_usd, 18);
  const feesNow = parseMetricValue(report.total_fees_usd, 18);

  const liquidity24h = computeChange(report.total_liquidity_usd_changes, 18, 24);
  const volume24h = computeChange(report.total_volume_usd_changes, 18, 24);
  const fees24h = computeChange(report.total_fees_usd_changes, 18, 24);
  const users24h = computeChange(report.unique_wallets_changes, 0, 24);
  const superpositions24h = computeChange(report.total_superpositions_changes, 0, 24);
  const transactions24h = computeChange(report.total_transactions_changes, 0, 24);

  const topLiquidityAssets = [...catalog.values()]
    .filter((asset) => asset.liquidityUsd > 0)
    .sort((left, right) => right.liquidityUsd - left.liquidityUsd)
    .slice(0, 10)
    .map((asset) => ({
      address: asset.address,
      symbol: asset.symbol,
      liquidityUsd: asset.liquidityUsd,
      liquidityAmount: asset.liquidityAmount,
      estimatedPriceUsd: asset.estimatedPriceUsd,
    }));

  const topVolumeAssets = [...catalog.values()]
    .filter((asset) => asset.volumeUsd > 0)
    .sort((left, right) => right.volumeUsd - left.volumeUsd)
    .slice(0, 10)
    .map((asset) => ({
      address: asset.address,
      symbol: asset.symbol,
      volumeUsd: asset.volumeUsd,
      volumeAmount: asset.volumeAmount,
      estimatedPriceUsd: asset.estimatedPriceUsd,
    }));

  const recentTransactions = (report.recent_transactions ?? [])
    .slice(0, options.recentTransactionLimit)
    .map((transaction) => ({
      timestamp: transaction.created_at,
      blockNumber: transaction.block_number,
      txHash: transaction.tx_hash,
      pair: `${normalizeTokenSymbol(transaction.base_token, catalog)}/${normalizeTokenSymbol(transaction.quote_token, catalog)}`,
      baseToken: transaction.base_token,
      quoteToken: transaction.quote_token,
      baseAmountUsd: transaction.base_amount_usd,
      quoteAmountUsd: transaction.quote_amount_usd,
    }));

  return {
    text: [
      'Superposition statistics snapshot',
      `- Total liquidity: ${formatUsd(liquidityNow)}`,
      `- Total volume: ${formatUsd(volumeNow)}`,
      `- Total fees: ${formatUsd(feesNow)}`,
      `- Unique wallets: ${formatCount(report.unique_wallets)}`,
      `- Total superpositions: ${formatCount(report.total_superpositions)}`,
      `- Total transactions: ${formatCount(report.total_transactions)}`,
      '',
      '24h change',
      liquidity24h ? summarizeTrend('Liquidity', liquidity24h.delta, liquidity24h.pct, formatUsd) : '- Liquidity: n/a',
      volume24h ? summarizeTrend('Volume', volume24h.delta, volume24h.pct, formatUsd) : '- Volume: n/a',
      fees24h ? summarizeTrend('Fees', fees24h.delta, fees24h.pct, formatUsd) : '- Fees: n/a',
      users24h ? summarizeTrend('Unique wallets', users24h.delta, users24h.pct, formatCount) : '- Unique wallets: n/a',
      superpositions24h ? summarizeTrend('Superpositions', superpositions24h.delta, superpositions24h.pct, formatCount) : '- Superpositions: n/a',
      transactions24h ? summarizeTrend('Transactions', transactions24h.delta, transactions24h.pct, formatCount) : '- Transactions: n/a',
    ].join('\n'),
    structured: {
      snapshot: {
        totalLiquidityUsd: liquidityNow,
        totalVolumeUsd: volumeNow,
        totalFeesUsd: feesNow,
        uniqueWallets: report.unique_wallets,
        totalSuperpositions: report.total_superpositions,
        totalTransactions: report.total_transactions,
      },
      changes24h: {
        liquidityUsd: liquidity24h,
        volumeUsd: volume24h,
        feesUsd: fees24h,
        uniqueWallets: users24h,
        totalSuperpositions: superpositions24h,
        totalTransactions: transactions24h,
      },
      topLiquidityAssets,
      topVolumeAssets,
      recentTransactions,
      series: options.includeHistory
        ? {
            totalLiquidityUsd: trimSeries(report.total_liquidity_usd_changes, 18, options.historyPoints),
            totalVolumeUsd: trimSeries(report.total_volume_usd_changes, 18, options.historyPoints),
            totalFeesUsd: trimSeries(report.total_fees_usd_changes, 18, options.historyPoints),
            uniqueWallets: trimSeries(report.unique_wallets_changes, 0, options.historyPoints),
            totalSuperpositions: trimSeries(report.total_superpositions_changes, 0, options.historyPoints),
            totalTransactions: trimSeries(report.total_transactions_changes, 0, options.historyPoints),
          }
        : undefined,
    },
  };
}

export function buildPositionsSummary(
  positions: PositionRecord[],
  report: StatisticsReport,
  options: {
    target: string;
    limit: number;
    sortBy: 'estimated_balance_usd' | 'volume' | 'usages';
    activeOnly: boolean;
  },
) {
  const catalog = buildAssetCatalog(report);
  const filtered = options.activeOnly
    ? positions.filter((position) => position.status.toLowerCase() === 'active')
    : positions;

  const statusCounts = new Map<string, number>();
  const tokenExposure = new Map<string, { symbol: string; amount: number; usd: number }>();

  const normalizedPositions = filtered.map((position) => {
    let estimatedBalanceUsd = 0;
    let estimatedAvailableUsd = 0;
    statusCounts.set(position.status, (statusCounts.get(position.status) ?? 0) + 1);

    for (let index = 0; index < position.tokens.length; index += 1) {
      const address = position.tokens[index].toLowerCase();
      const asset = catalog.get(address);
      const amount = parseMetricValue(position.balances[index], asset?.decimals ?? 18);
      const availableAmount = parseMetricValue(position.available_balances[index], asset?.decimals ?? 18);
      const usd = amount * (asset?.estimatedPriceUsd ?? 0);
      const availableUsd = availableAmount * (asset?.estimatedPriceUsd ?? 0);

      estimatedBalanceUsd += usd;
      estimatedAvailableUsd += availableUsd;

      const exposure = tokenExposure.get(address) ?? {
        symbol: asset?.symbol ?? truncateMiddle(address),
        amount: 0,
        usd: 0,
      };
      exposure.amount += amount;
      exposure.usd += usd;
      tokenExposure.set(address, exposure);
    }

    return {
      id: position.id,
      wallet: position.wallet,
      vault: position.vault,
      status: position.status,
      modelName: position.model_name,
      feeName: position.fee_name,
      pricerName: position.pricer_name,
      tokenSymbols: position.tokens.map((token) => normalizeTokenSymbol(token, catalog)),
      volumeUsd: position.volume,
      usages: position.usages,
      estimatedBalanceUsd,
      estimatedAvailableUsd,
    };
  });

  const sorters = {
    estimated_balance_usd: (left: typeof normalizedPositions[number], right: typeof normalizedPositions[number]) => right.estimatedBalanceUsd - left.estimatedBalanceUsd,
    volume: (left: typeof normalizedPositions[number], right: typeof normalizedPositions[number]) => right.volumeUsd - left.volumeUsd,
    usages: (left: typeof normalizedPositions[number], right: typeof normalizedPositions[number]) => right.usages - left.usages,
  };

  normalizedPositions.sort(sorters[options.sortBy]);

  return {
    text: `Superposition positions for ${options.target}`,
    structured: {
      target: options.target,
      totalPositions: filtered.length,
      statusCounts: Object.fromEntries([...statusCounts.entries()].sort(([a], [b]) => a.localeCompare(b))),
      totalEstimatedBalanceUsd: normalizedPositions.reduce((sum, item) => sum + item.estimatedBalanceUsd, 0),
      totalEstimatedAvailableUsd: normalizedPositions.reduce((sum, item) => sum + item.estimatedAvailableUsd, 0),
      totalReportedVolumeUsd: normalizedPositions.reduce((sum, item) => sum + item.volumeUsd, 0),
      totalUsages: normalizedPositions.reduce((sum, item) => sum + item.usages, 0),
      topTokenExposure: [...tokenExposure.entries()]
        .map(([address, value]) => ({ address, symbol: value.symbol, amount: value.amount, estimatedUsd: value.usd }))
        .sort((left, right) => right.estimatedUsd - left.estimatedUsd)
        .slice(0, 10),
      positions: normalizedPositions.slice(0, options.limit),
    },
  };
}

export function buildTransactionsSummary(
  transactions: TransactionRecord[],
  report: StatisticsReport,
  options: { target: string; limit: number },
) {
  const catalog = buildAssetCatalog(report);
  const sliced = transactions.slice(0, options.limit).map((transaction) => ({
    timestamp: new Date(transaction.created_at * 1000).toISOString(),
    blockNumber: transaction.block_number,
    txHash: transaction.tx_hash,
    maker: transaction.maker,
    pair: `${normalizeTokenSymbol(transaction.taker_asset, catalog)}/${normalizeTokenSymbol(transaction.maker_asset, catalog)}`,
    takerAsset: transaction.taker_asset,
    makerAsset: transaction.maker_asset,
    takerAmountUsd: transaction.taker_amount_usd,
    makerAmountUsd: transaction.maker_amount_usd,
  }));

  return {
    text: `Superposition transactions for ${options.target}`,
    structured: {
      target: options.target,
      returnedTransactions: sliced.length,
      totalMakerAmountUsd: sliced.reduce((sum, item) => sum + item.makerAmountUsd, 0),
      uniquePairs: new Set(sliced.map((item) => item.pair)).size,
      transactions: sliced,
    },
  };
}

export async function buildAnalyticsSummary(
  config: AppConfig,
  options: {
    wallet?: string;
    includeRecentTransactions: boolean;
    limit: number;
    chainId?: number;
    appId?: string;
  },
) {
  const target = options.wallet ?? 'all';
  const chainId = options.chainId ?? config.defaultChainId;
  const appId = options.appId ?? config.defaultAppId;
  const [report, positions, transactions] = await Promise.all([
    fetchSuperpositionReport(config, chainId),
    fetchSuperpositionPositions(config, target, appId, chainId),
    options.includeRecentTransactions ? fetchSuperpositionTransactions(config, 'all', appId, chainId) : Promise.resolve([]),
  ]);

  const statsSummary = buildStatisticsSummary(report, {
    includeHistory: false,
    historyPoints: 0,
    recentTransactionLimit: Math.min(options.limit, 10),
  });
  const positionsSummary = buildPositionsSummary(positions, report, {
    target,
    limit: options.limit,
    sortBy: 'estimated_balance_usd',
    activeOnly: false,
  });
  const transactionsSummary = options.includeRecentTransactions
    ? buildTransactionsSummary(transactions, report, {
        target: 'all',
        limit: Math.min(options.limit, 10),
      })
    : null;

  return {
    text: [options.wallet ? `BarterSwap wallet analytics for ${options.wallet}` : 'BarterSwap protocol analytics', '', statsSummary.text, '', positionsSummary.text, ...(transactionsSummary ? ['', transactionsSummary.text] : [])].join('\n'),
    structured: {
      scope: options.wallet ? 'wallet' : 'protocol',
      chainId,
      appId,
      wallet: options.wallet ?? null,
      network: statsSummary.structured,
      positions: positionsSummary.structured,
      recentTransactions: transactionsSummary?.structured,
    },
  };
}

export async function callServiceApi(
  config: AppConfig,
  serviceName: ServiceName,
  options: ApiRequestInput,
) {
  const isMutation = options.method !== 'GET';
  if (isMutation && !config.allowMutations) {
    throw new Error(
      'Mutating API calls are disabled. Set BARTERSWAP_ALLOW_MUTATIONS=true to enable POST/PUT/PATCH/DELETE requests.',
    );
  }

  const service =
    serviceName === 'router'
      ? buildRouterService(config, resolveChain(config.defaultChainId))
      : serviceName === 'tokens'
        ? buildTokensService(config)
        : buildSuperpositionService(config);

  return requestService(service, {
    ...options,
    timeoutMs: options.timeoutMs ?? config.requestTimeoutMs,
  });
}

export function formatApiError(error: unknown): Record<string, unknown> {
  if (error instanceof HttpRequestError) {
    return {
      status: error.status,
      url: error.url,
      message: error.message,
      responseText: error.responseText,
    };
  }

  return {
    message: error instanceof Error ? error.message : String(error),
  };
}
