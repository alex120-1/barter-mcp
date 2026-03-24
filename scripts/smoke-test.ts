import { access } from 'node:fs/promises';
import { constants } from 'node:fs';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function ensureBuiltServer() {
  try {
    await access('dist/index.js', constants.F_OK);
  } catch {
    throw new Error("Build not found. Run 'npm run build' first.");
  }
}

async function main() {
  await ensureBuiltServer();

  const client = new Client({
    name: 'barterswap-smoke-test',
    version: '1.0.0',
  });

  const transport = new StdioClientTransport({
    command: 'node',
    args: ['dist/index.js'],
    cwd: process.cwd(),
    stderr: 'pipe',
    env: process.env,
  });

  transport.stderr?.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  try {
    await client.connect(transport);

    const tools = await client.listTools();
    console.log('Available tools:');
    for (const tool of tools.tools) {
      console.log(`- ${tool.name}`);
    }

    console.log('\nSmoke check: get_superposition_statistics');
    const stats = await client.callTool({
      name: 'get_superposition_statistics',
      arguments: {
        recentTransactionLimit: 3,
      },
    });
    console.log(JSON.stringify(stats.structuredContent, null, 2).slice(0, 2000));

    console.log('\nSmoke check: get_superposition_positions');
    const positions = await client.callTool({
      name: 'get_superposition_positions',
      arguments: {
        target: '0x6e797B975B99a20d539786e5c4a32218a3d6d80E',
        limit: 3,
      },
    });
    console.log(JSON.stringify(positions.structuredContent, null, 2).slice(0, 2000));

    console.log('\nSmoke check: get_superposition_auth_challenge');
    const challenge = await client.callTool({
      name: 'get_superposition_auth_challenge',
      arguments: {},
    });
    console.log(JSON.stringify(challenge.structuredContent, null, 2).slice(0, 1000));

    console.log('\nSmoke check: prepare_superposition_creation');
    const preparedCreation = await client.callTool({
      name: 'prepare_superposition_creation',
      arguments: {
        chain: 1,
        walletAddress: '0x6e797B975B99a20d539786e5c4a32218a3d6d80E',
        model: {
          tag: 'demo',
          tokens: [
            '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            '0xdac17f958d2ee523a2206206994597c13d831ec7',
          ],
        },
        includeEnv: false,
      },
    });
    console.log(JSON.stringify(preparedCreation.structuredContent, null, 2).slice(0, 2000));

    console.log('\nSmoke check: get_swap_route');
    const route = await client.callTool({
      name: 'get_swap_route',
      arguments: {
        chain: 1,
        source: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        target: '0xdac17f958d2ee523a2206206994597c13d831ec7',
        sellAmount: '1000000',
      },
    });
    console.log(JSON.stringify(route.structuredContent ?? route.content, null, 2).slice(0, 2000));

    console.log('\nSmoke check: get_router_transactions');
    const routerTransactions = await client.callTool({
      name: 'get_router_transactions',
      arguments: {},
    });
    console.log(JSON.stringify(routerTransactions.structuredContent, null, 2).slice(0, 2000));

    console.log('\nSmoke test finished.');
  } finally {
    await transport.close();
  }
}

main().catch((error) => {
  console.error('Smoke test failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
