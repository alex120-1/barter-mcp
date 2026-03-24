# BarterSwap MCP

MCP server for BarterSwap analytics, swap preparation, and Superposition auth and creation workflows.

## Tools

Read and analytics:
- `get_chain_tokens`
- `get_swap_route`
- `get_swap_environment`
- `get_superposition_auth_challenge`
- `check_superposition_auth_token`
- `get_superposition_statistics`
- `get_superposition_positions`
- `get_superposition_transactions`
- `get_barterswap_analytics`
- `get_router_transactions`

Preparation and execution helpers:
- `prepare_swap_transaction`
- `exchange_superposition_auth_token`
- `prepare_superposition_creation`
- `create_superposition_position`

Generic passthrough:
- `call_router_api`
- `call_tokens_api`
- `call_superposition_api`

`POST`, `PUT`, `PATCH`, and `DELETE` are blocked in passthrough mode by default. Enable them with `BARTERSWAP_ALLOW_MUTATIONS=true`.

## What This Server Does

- Gets BarterSwap router routes via `/route`
- Fetches router metadata via `/env`
- Prepares swap execution with approval hints and ready-to-submit calldata
- Handles Superposition auth prep via `/auth/challenge`, `/auth/token`, and `/auth/check`
- Prepares Superposition creation requests for authenticated `POST /{chainId}/positions`
- Builds analytics for aggregate and wallet-specific Superposition activity
- Runs both as local `stdio` MCP and remote `Streamable HTTP` MCP

## Install

```bash
npm install
npm run build
```

## Environment

Copy `.env.example` to `.env` or provide the same variables in your MCP host.

Core:
- `BARTERSWAP_APP_ID`
- `BARTERSWAP_CHAIN_ID`
- `BARTERSWAP_REQUEST_TIMEOUT_MS`
- `BARTERSWAP_TRANSPORT`
- `HOST`
- `PORT`

Router:
- `BARTERSWAP_ROUTER_BASE_URL`
- `BARTERSWAP_ROUTER_API_KEY`
- `BARTERSWAP_ROUTER_HEADERS_JSON`

Tokens:
- `BARTERSWAP_TOKENS_API_BASE_URL`
- `BARTERSWAP_TOKENS_HEADERS_JSON`

Superposition:
- `BARTERSWAP_SUPERPOSITION_BASE_URL`
- `BARTERSWAP_SUPERPOSITION_JWT`
- `BARTERSWAP_SUPERPOSITION_HEADERS_JSON`

Request metadata:
- `BARTERSWAP_ORIGIN`
- `BARTERSWAP_REFERER`
- `BARTERSWAP_SOURCE_TAG`
- `BARTERSWAP_PUBLIC_BASE_URL`

Behavior:
- `BARTERSWAP_ALLOW_MUTATIONS`

## Local MCP Usage

For local MCP clients such as Codex:

```bash
npm run build
npm start
```

Example Codex config:

```toml
[mcp_servers.barterswap]
command = "node"
args = ["C:/Users/proma/OneDrive/Рабочий стол/mcp/dist/index.js"]

[mcp_servers.barterswap.env]
BARTERSWAP_APP_ID = "87378747-4d18-47e4-8835-f21fa069a533"
BARTERSWAP_CHAIN_ID = "1"
BARTERSWAP_ALLOW_MUTATIONS = "false"
```

## Remote HTTP Usage

To run as a remote MCP server:

```powershell
npm run build
$env:BARTERSWAP_TRANSPORT="http"
$env:HOST="0.0.0.0"
$env:PORT="3000"
npm run start:http
```

Health check:

```bash
curl http://localhost:3000/health
```

Remote MCP endpoint:

```text
POST /mcp
```

If your MCP client supports remote servers, point it to `https://your-domain.example/mcp`.

## Smoke Test

```bash
npm run build
npm run smoke
```

The smoke test validates:
- MCP startup over `stdio`
- tool registration
- aggregate Superposition statistics
- wallet Superposition positions
- auth challenge retrieval
- Superposition creation preparation
- router error surfacing

## Fly.io Deployment

This repo includes:
- `Dockerfile`
- `fly.toml`
- `.dockerignore`

Suggested deployment flow:

```bash
fly launch --copy-config --now
fly secrets set BARTERSWAP_ROUTER_API_KEY=...
fly secrets set BARTERSWAP_SUPERPOSITION_JWT=...
fly deploy
```

The service exposes:
- `GET /health`
- `POST /mcp`

Recommended production settings:
- keep `BARTERSWAP_ALLOW_MUTATIONS=false` unless you intentionally want passthrough writes
- keep router auth and Superposition JWT in Fly secrets
- set `BARTERSWAP_PUBLIC_BASE_URL` to your final Fly domain

## Current API Notes

- On `2026-03-24`, `POST https://superposition.barterswap.xyz/1/positions` required both `x-wallet-address` and `authorization`.
- On `2026-03-24`, `GET https://superposition.barterswap.xyz/auth/challenge` returned a live nonce successfully.
- On `2026-03-24`, `POST https://api2.eth.barterswap.xyz/route` returned `401`, so router auth is likely required for production swap tools.
- On `2026-03-24`, `https://s.barterswap.xyz/transactions` returned `502 Bad Gateway`, and the MCP preserves that upstream error in structured form.
