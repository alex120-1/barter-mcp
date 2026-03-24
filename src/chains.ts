export interface ChainInfo {
  chainId: number;
  canonicalName: string;
  routerSubdomain: string;
}

const CHAIN_ALIASES: Record<string, ChainInfo> = {
  ethereum: { chainId: 1, canonicalName: 'ethereum', routerSubdomain: 'eth' },
  eth: { chainId: 1, canonicalName: 'ethereum', routerSubdomain: 'eth' },
  '1': { chainId: 1, canonicalName: 'ethereum', routerSubdomain: 'eth' },
  arbitrum: { chainId: 42161, canonicalName: 'arbitrum', routerSubdomain: 'arb' },
  arb: { chainId: 42161, canonicalName: 'arbitrum', routerSubdomain: 'arb' },
  '42161': { chainId: 42161, canonicalName: 'arbitrum', routerSubdomain: 'arb' },
  gnosis: { chainId: 100, canonicalName: 'gnosis', routerSubdomain: 'gno' },
  gno: { chainId: 100, canonicalName: 'gnosis', routerSubdomain: 'gno' },
  '100': { chainId: 100, canonicalName: 'gnosis', routerSubdomain: 'gno' },
  base: { chainId: 8453, canonicalName: 'base', routerSubdomain: 'base' },
  '8453': { chainId: 8453, canonicalName: 'base', routerSubdomain: 'base' },
};

export function resolveChain(input: string | number): ChainInfo {
  const key = String(input).trim().toLowerCase();
  const resolved = CHAIN_ALIASES[key];

  if (!resolved) {
    throw new Error(
      `Unsupported chain '${input}'. Supported values include ethereum/eth/1, arbitrum/arb/42161, gnosis/gno/100, base/8453.`,
    );
  }

  return resolved;
}
