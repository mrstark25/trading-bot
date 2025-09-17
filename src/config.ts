import { config } from 'dotenv';
config();

export const CONFIG = {
  BOT_TOKEN: process.env.BOT_TOKEN!,
  SUPABASE_URL: process.env.SUPABASE_URL!,
  SUPABASE_KEY: process.env.SUPABASE_KEY!,
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY!,
  BASE_RPC: process.env.BASE_RPC || 'https://mainnet.base.org',
  
  // TRADING
  UNISWAP_ROUTER: '0x2626664c2603336E57B271c5C0b26F421741e481', // Base SwapRouter
  WETH: '0x4200000000000000000000000000000000000006',
  UNISWAP_QUOTER: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  UNISWAP_FACTORY: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
  MAX_SLIPPAGE: 1,
  GAS_LIMIT: 300000,
  GAS_BUFFER: 30,
  MAX_GAS_PRICE: 50,
  DEADLINE_MINUTES: 20,
  MIN_ETH_TRADE: '0.0005'
} as const;


// Validate required env vars
const required = ['BOT_TOKEN', 'SUPABASE_URL', 'SUPABASE_KEY', 'ENCRYPTION_KEY'];
const missing = required.filter(key => !process.env[key]);
if (missing.length > 0) {
  throw new Error(`Missing env vars: ${missing.join(', ')}`);
}
