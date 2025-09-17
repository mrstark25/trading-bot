export interface User {
  id: string;
  telegram_id: number;
  wallet_address: string;
  encrypted_private_key: string;
  created_at: string;
}

export interface Token {
  id: string;
  contract_address: string;
  symbol: string;
  name: string;
  decimals: number;
  price_usd?: number;
}

export interface Transaction {
  id: string;
  user_id: string;
  token_id: string;
  type: 'buy' | 'sell';
  amount_tokens: string;
  amount_eth: string;
  tx_hash: string;
  status: 'pending' | 'confirmed' | 'failed';
  created_at: string;
}

export interface BotContext extends Context {
  user?: User;
  session: Record<string, any>;
}

import { Context } from 'grammy';