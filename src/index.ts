import express from 'express';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as z from 'zod/v4';

import {
  buildAnalyticsSummary,
  buildPositionsSummary,
  buildStatisticsSummary,
  buildTransactionsSummary,
  callServiceApi,
  checkSuperpositionToken,
  createSuperpositionPosition,
  exchangeSuperpositionToken,
  fetchChainTokens,
  fetchRouterEnv,
  fetchRouterTransactions,
  fetchSuperpositionAuthChallenge,
  fetchSuperpositionPositions,
  fetchSuperpositionReport,
  fetchSuperpositionTransactions,
  fetchSwapRoute,
  formatApiError,
  prepareSuperpositionCreation,
  prepareSwapTransaction,
} from './barterswap.js';
import { loadConfig, type ServiceName } from './config.js';
import { safeJsonStringify } from './format.js';

const config = loadConfig();

function toolResult(
  text: string,
  structuredContent: Record<string, unknown>,
  isError = false,
) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent,
    isError,
  };
}

function buildServer() {
  const server = new McpServer(
    { name: 'barterswap-mcp', version: '0.2.0' },
    { capabilities: { logging: {} } },
  );

  server.registerTool(
    'get_chain_tokens',
    {
      description: 'Get token metadata and price data for a chain from the BarterSwap tokens API.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        chainId: z.number().int().positive().describe('Numeric chain id, for example 1 or 42161.'),
      },
    },
    async ({ chainId }) => {
      try {
        const data = await fetchChainTokens(config, chainId);
        return toolResult(`Tokens for chain ${chainId}`, { chainId, data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult(`Failed to fetch tokens for chain ${chainId}`, formatted, true);
      }
    },
  );

  server.registerTool(
    'get_swap_route',
    {
      description: 'Find the best swap route for a pair and amount.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        chain: z.union([z.string(), z.number()]).describe('Chain alias or id.'),
        source: z.string().describe('Source token address.'),
        target: z.string().describe('Target token address.'),
        sellAmount: z.string().describe('Amount in smallest token units.'),
        typeFilters: z.array(z.string()).optional().describe('Optional DEX filters.'),
      },
    },
    async ({ chain, source, target, sellAmount, typeFilters }) => {
      try {
        const result = await fetchSwapRoute(config, {
          chain,
          source,
          target,
          sellAmount,
          typeFilters,
        });
        return toolResult(`Best swap route on chain ${result.chain.chainId}`, {
          chain: result.chain,
          route: result.route,
        });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to fetch swap route', formatted, true);
      }
    },
  );

  server.registerTool(
    'prepare_swap_transaction',
    {
      description: 'Prepare all data needed to execute a swap, including approval hints, swap calldata, and ordered instructions.',
      inputSchema: {
        chain: z.union([z.string(), z.number()]).describe('Chain alias or id.'),
        source: z.string().describe('Source token address.'),
        target: z.string().describe('Target token address.'),
        sellAmount: z.string().describe('Amount in smallest token units.'),
        recipient: z.string().describe('Address receiving the output token.'),
        origin: z.string().describe('Address that will submit the transaction.'),
        slippageBps: z.number().int().min(0).max(5000).default(100).describe('Default 100 = 1%.'),
        minReturn: z.string().optional().describe('Optional explicit minimum output in smallest units.'),
        deadline: z.string().optional().describe('Optional deadline timestamp in milliseconds.'),
        typeFilters: z.array(z.string()).optional(),
      },
    },
    async ({ chain, source, target, sellAmount, recipient, origin, slippageBps, minReturn, deadline, typeFilters }) => {
      try {
        const prepared = await prepareSwapTransaction(config, {
          chain,
          source,
          target,
          sellAmount,
          recipient,
          origin,
          slippageBps,
          minReturn,
          deadline,
          typeFilters,
        });

        return toolResult(
          prepared.instructions.join('\n'),
          prepared as unknown as Record<string, unknown>,
        );
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to prepare swap transaction', formatted, true);
      }
    },
  );

  server.registerTool(
    'get_swap_environment',
    {
      description: 'Fetch router environment metadata, including facade/spender information when available.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        chain: z.union([z.string(), z.number()]).describe('Chain alias or id.'),
      },
    },
    async ({ chain }) => {
      try {
        const result = await fetchRouterEnv(config, chain);
        return toolResult(`Swap environment for chain ${result.chain.chainId}`, result as unknown as Record<string, unknown>);
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to fetch swap environment', formatted, true);
      }
    },
  );

  server.registerTool(
    'get_superposition_auth_challenge',
    {
      description: 'Get a SIWE nonce for Superposition authentication.',
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    async () => {
      try {
        const data = await fetchSuperpositionAuthChallenge(config);
        return toolResult('Superposition auth challenge', { data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to fetch Superposition auth challenge', formatted, true);
      }
    },
  );

  server.registerTool(
    'exchange_superposition_auth_token',
    {
      description: 'Exchange a signed SIWE message for a Superposition JWT.',
      inputSchema: {
        walletAddress: z.string(),
        signature: z.string(),
        message: z.string(),
      },
    },
    async ({ walletAddress, signature, message }) => {
      try {
        const data = await exchangeSuperpositionToken(config, {
          walletAddress,
          signature,
          message,
        });
        return toolResult('Superposition auth token exchange result', { data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to exchange Superposition auth token', formatted, true);
      }
    },
  );

  server.registerTool(
    'check_superposition_auth_token',
    {
      description: 'Check whether a Superposition JWT is valid for a wallet.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        walletAddress: z.string(),
        jwt: z.string().optional(),
      },
    },
    async ({ walletAddress, jwt }) => {
      try {
        const data = await checkSuperpositionToken(config, { walletAddress, jwt });
        return toolResult('Superposition auth token check', { data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to check Superposition auth token', formatted, true);
      }
    },
  );

  server.registerTool(
    'prepare_superposition_creation',
    {
      description: 'Prepare the authenticated API request and execution instructions needed to create a Superposition.',
      inputSchema: {
        chain: z.union([z.string(), z.number()]),
        walletAddress: z.string(),
        model: z.record(z.string(), z.unknown()),
        deadline: z.string().optional(),
        jwt: z.string().optional(),
        includeEnv: z.boolean().default(true),
      },
    },
    async ({ chain, walletAddress, model, deadline, jwt, includeEnv }) => {
      try {
        const prepared = await prepareSuperpositionCreation(config, {
          chain,
          walletAddress,
          model,
          deadline,
          jwt,
          includeEnv,
        });
        return toolResult(prepared.instructions.join('\n'), prepared as unknown as Record<string, unknown>);
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to prepare Superposition creation', formatted, true);
      }
    },
  );

  server.registerTool(
    'create_superposition_position',
    {
      description: 'Authenticated helper for creating a Superposition position directly through the API.',
      inputSchema: {
        chain: z.union([z.string(), z.number()]),
        walletAddress: z.string(),
        model: z.record(z.string(), z.unknown()),
        deadline: z.string().optional(),
        jwt: z.string().optional(),
      },
    },
    async ({ chain, walletAddress, model, deadline, jwt }) => {
      try {
        const data = await createSuperpositionPosition(config, {
          chain,
          walletAddress,
          model,
          deadline,
          jwt,
        });
        return toolResult('Superposition create position response', { data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult('Failed to create Superposition position', formatted, true);
      }
    },
  );

  server.registerTool(
    'get_superposition_statistics',
    {
      description: 'Fetch aggregated Superposition metrics with optional history.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        chainId: z.number().int().positive().default(config.defaultChainId),
        includeHistory: z.boolean().default(false),
        historyPoints: z.number().int().min(1).max(200).default(24),
        recentTransactionLimit: z.number().int().min(1).max(50).default(10),
      },
    },
    async ({ chainId, includeHistory, historyPoints, recentTransactionLimit }) => {
      const report = await fetchSuperpositionReport(config, chainId);
      const summary = buildStatisticsSummary(report, {
        includeHistory,
        historyPoints,
        recentTransactionLimit,
      });
      return toolResult(summary.text, summary.structured as Record<string, unknown>);
    },
  );

  server.registerTool(
    'get_superposition_positions',
    {
      description: 'Fetch Superposition positions for all positions or for a specific wallet.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        target: z.string().default('all'),
        appId: z.string().default(config.defaultAppId),
        chainId: z.number().int().positive().default(config.defaultChainId),
        limit: z.number().int().min(1).max(50).default(10),
        sortBy: z.enum(['estimated_balance_usd', 'volume', 'usages']).default('estimated_balance_usd'),
        activeOnly: z.boolean().default(false),
      },
    },
    async ({ target, appId, chainId, limit, sortBy, activeOnly }) => {
      const [report, positions] = await Promise.all([
        fetchSuperpositionReport(config, chainId),
        fetchSuperpositionPositions(config, target, appId, chainId),
      ]);
      const summary = buildPositionsSummary(positions, report, {
        target,
        limit,
        sortBy,
        activeOnly,
      });
      return toolResult(summary.text, summary.structured as Record<string, unknown>);
    },
  );

  server.registerTool(
    'get_superposition_transactions',
    {
      description: 'Fetch Superposition transactions for all or for a target path segment.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        target: z.string().default('all'),
        appId: z.string().default(config.defaultAppId),
        chainId: z.number().int().positive().default(config.defaultChainId),
        limit: z.number().int().min(1).max(100).default(20),
      },
    },
    async ({ target, appId, chainId, limit }) => {
      const [report, transactions] = await Promise.all([
        fetchSuperpositionReport(config, chainId),
        fetchSuperpositionTransactions(config, target, appId, chainId),
      ]);
      const summary = buildTransactionsSummary(transactions, report, { target, limit });
      return toolResult(summary.text, summary.structured as Record<string, unknown>);
    },
  );

  server.registerTool(
    'get_barterswap_analytics',
    {
      description: 'High-level analytics summary for the protocol or a specific wallet.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        wallet: z.string().optional(),
        appId: z.string().default(config.defaultAppId),
        chainId: z.number().int().positive().default(config.defaultChainId),
        includeRecentTransactions: z.boolean().default(true),
        limit: z.number().int().min(1).max(20).default(10),
      },
    },
    async ({ wallet, appId, chainId, includeRecentTransactions, limit }) => {
      const summary = await buildAnalyticsSummary(config, {
        wallet,
        appId,
        chainId,
        includeRecentTransactions,
        limit,
      });
      return toolResult(summary.text, summary.structured as Record<string, unknown>);
    },
  );

  server.registerTool(
    'get_router_transactions',
    {
      description: 'Fetch the public router transactions endpoint and surface upstream errors cleanly.',
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    async () => {
      try {
        const data = await fetchRouterTransactions(config);
        return toolResult('Router transactions endpoint response', { data });
      } catch (error) {
        const formatted = formatApiError(error);
        return toolResult(
          `Router transactions endpoint error\n${safeJsonStringify(formatted)}`,
          formatted,
          true,
        );
      }
    },
  );

  function registerPassthroughTool(
    name: string,
    serviceName: ServiceName,
    description: string,
  ) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: {
          path: z.string(),
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
          query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
          body: z.unknown().optional(),
          timeoutMs: z.number().int().min(1000).max(120000).optional(),
        },
      },
      async ({ path, method, query, body, timeoutMs }) => {
        try {
          const response = await callServiceApi(config, serviceName, {
            path,
            method,
            query,
            body,
            timeoutMs,
          });

          return toolResult(`${method} ${response.url}`, {
            url: response.url,
            status: response.status,
            contentType: response.contentType,
            data: response.data,
          });
        } catch (error) {
          const formatted = formatApiError(error);
          return toolResult(`${method} ${path}`, formatted, true);
        }
      },
    );
  }

  registerPassthroughTool('call_router_api', 'router', 'Generic BarterSwap router API passthrough.');
  registerPassthroughTool('call_tokens_api', 'tokens', 'Generic BarterSwap tokens API passthrough.');
  registerPassthroughTool('call_superposition_api', 'superposition', 'Generic Superposition API passthrough.');

  return server;
}

async function startStdioServer() {
  const server = buildServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function startHttpServer() {
  const app = createMcpExpressApp({ host: config.host });
  app.use(express.json({ limit: '2mb' }));

  app.post('/mcp', async (req, res) => {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on('close', () => {
        transport.close();
        server.close();
      });
    } catch (error) {
      console.error('Failed to handle HTTP MCP request:', error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
  });

  app.delete('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
  });

  app.get('/health', (_req, res) => {
    res.status(200).send('ok');
  });

  app.listen(config.port, config.host, () => {
    console.log(`BarterSwap MCP HTTP server listening on ${config.host}:${config.port}`);
  });
}

async function main() {
  if (config.transport === 'http') {
    await startHttpServer();
    return;
  }

  await startStdioServer();
}

main().catch((error) => {
  console.error('BarterSwap MCP server failed to start:', error);
  process.exit(1);
});
