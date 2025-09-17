import { createClient } from '@supabase/supabase-js';
import { CONFIG } from './config';
import { User, Token, Transaction } from './types';
import CryptoJS from 'crypto-js';

const supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);

export class Database {
  // Create user with wallet
  static async createUser(telegramId: number, username: string, walletAddress: string, privateKey: string): Promise<User> {
    const encryptedPK = CryptoJS.AES.encrypt(privateKey, CONFIG.ENCRYPTION_KEY).toString();
    
    const { data, error } = await supabase
      .from('users')
      .insert({
        telegram_id: telegramId,
        username,
        wallet_address: walletAddress,
        encrypted_private_key: encryptedPK,
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // Get user by telegram ID
  static async getUser(telegramId: number): Promise<User | null> {
    const { data } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', telegramId)
      .single();

    return data;
  }

  // Get user by wallet address
  static async getUserByWalletAddress(walletAddress: string): Promise<User | null> {
    const { data } = await supabase
      .from('users')
      .select('*')
      .eq('wallet_address', walletAddress.toLowerCase())
      .single();

    return data;
  }

  // Update user's wallet
  static async updateUserWallet(userId: string, walletAddress: string, privateKey: string): Promise<User> {
    const encryptedPK = CryptoJS.AES.encrypt(privateKey, CONFIG.ENCRYPTION_KEY).toString();
    
    const { data, error } = await supabase
      .from('users')
      .update({
        wallet_address: walletAddress,
        encrypted_private_key: encryptedPK,
      })
      .eq('id', userId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // Get decrypted private key
  static async getPrivateKey(userId: string): Promise<string> {
    const { data, error } = await supabase
      .from('users')
      .select('encrypted_private_key')
      .eq('id', userId)
      .single();

    if (error) throw error;
    
    return CryptoJS.AES.decrypt(data.encrypted_private_key, CONFIG.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);
  }

  // Save token info
 static async saveToken(address: string, symbol: string, name: string, decimals: number, price?: number): Promise<Token> {
  const contractAddress = address.toLowerCase();
  
  const tokenData = {
    contract_address: contractAddress,
    symbol,
    name,
    decimals,
    price_usd: price,
  };

  try {
    // Try upsert first
    const { data, error } = await supabase
      .from('tokens')
      .upsert(tokenData, { 
        onConflict: 'contract_address',
        ignoreDuplicates: false 
      })
      .select()
      .single();

    if (!error) {
      return data;
    }

    // If upsert fails with duplicate key error, do explicit update
    if (error.code === '23505') {
      console.log('Upsert failed, doing explicit update...');
      
      const { data: updateData, error: updateError } = await supabase
        .from('tokens')
        .update({
          symbol,
          name,
          decimals,
          price_usd: price,
        })
        .eq('contract_address', contractAddress)
        .select()
        .single();

      if (updateError) {
        console.error('Update also failed:', updateError);
        // If update fails, just return the existing token
        const { data: existingData } = await supabase
          .from('tokens')
          .select('*')
          .eq('contract_address', contractAddress)
          .single();
        
        return existingData || tokenData as Token;
      }

      return updateData;
    }

    // For other errors, throw them
    throw error;

  } catch (error) {
    console.error('saveToken final error:', error);
    
    // Last resort: return a mock token object to prevent bot from crashing
    return {
      id: 'temp-id',
      contract_address: contractAddress,
      symbol,
      name,
      decimals,
      price_usd: price,
      created_at: new Date().toISOString(),
    } as Token;
  }
}

  // Get token
  static async getToken(address: string): Promise<Token | null> {
    const { data } = await supabase
      .from('tokens')
      .select('*')
      .eq('contract_address', address.toLowerCase())
      .single();

    return data;
  }

  // Save transaction
static async saveTransaction(
  userId: string,
  tokenId: string,
  type: 'buy' | 'sell',
  amountTokens: string,
  amountEth: string,
  txHash: string
): Promise<Transaction> {
  const { data, error } = await supabase
    .from('transactions')
    .insert({
      user_id: userId,
      token_id: tokenId,
      type,
      amount_tokens: amountTokens,
      amount_eth: amountEth,
      tx_hash: txHash,
      status: 'pending', // Start as pending
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

// Add this method to database.ts
static async confirmTransaction(txHash: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('transactions')
      .update({ status: 'confirmed' })
      .eq('tx_hash', txHash);

    if (error) {
      console.error('Error confirming transaction:', error);
    } else {
      console.log(`Transaction ${txHash} confirmed in database`);
    }
  } catch (error) {
    console.error('Error confirming transaction:', error);
  }
}

  // Get user transactions
  static async getUserTransactions(userId: string, limit = 10): Promise<Transaction[]> {
    const { data, error } = await supabase
      .from('transactions')
      .select(`
        *,
        tokens(symbol, name)
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data || [];
  }

  // Get all tokens that user has interacted with
  static async getAllUserTokens(userId: string): Promise<Token[]> {
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select(`
          tokens(*)
        `)
        .eq('user_id', userId);

      if (error) throw error;

      // Extract unique tokens
      const tokensMap = new Map();
      if (data) {
        data.forEach(transaction => {
          if (transaction.tokens) {
            const token = transaction.tokens as Token;
            tokensMap.set(token.contract_address, token);
          }
        });
      }

      return Array.from(tokensMap.values());
    } catch (error) {
      console.error('Error getting all user tokens:', error);
      return [];
    }
  }

  // Get calculated token balances from database transactions
  static async getCalculatedTokenBalances(userId: string): Promise<any[]> {
    try {
      const { data: transactions, error } = await supabase
        .from('transactions')
        .select(`
          *,
          tokens(*)
        `)
        .eq('user_id', userId);

      if (error) throw error;

      const balances: Record<string, {
        token: Token;
        balance: number;
        invested: number;
      }> = {};

      if (transactions) {
        transactions.forEach(tx => {
          const token = tx.tokens as Token;
          if (!token) return;

          const key = token.contract_address;
          if (!balances[key]) {
            balances[key] = {
              token,
              balance: 0,
              invested: 0
            };
          }

          const amountTokens = parseFloat(tx.amount_tokens) || 0;
          const amountEth = parseFloat(tx.amount_eth) || 0;

          if (tx.type === 'buy') {
            balances[key].balance += amountTokens;
            balances[key].invested += amountEth;
          } else if (tx.type === 'sell') {
            balances[key].balance -= amountTokens;
            balances[key].invested -= amountEth;
          }
        });
      }

      // Return all balances (including negative ones for debugging)
      return Object.values(balances).map(item => ({
        symbol: item.token.symbol,
        name: item.token.name,
        contract_address: item.token.contract_address,
        decimals: item.token.decimals,
        balance: item.balance,
        invested: item.invested
      }));

    } catch (error) {
      console.error('Error calculating token balances:', error);
      return [];
    }
  }

  // Get user holdings (improved version)
  static async getUserHoldings(userId: string) {
    try {
      // Get calculated balances from transactions
      const calculatedBalances = await this.getCalculatedTokenBalances(userId);
      
      // Filter to only positive balances above dust threshold
      return calculatedBalances.filter(holding => holding.balance > 0.000001);

    } catch (error) {
      console.error('Error getting holdings:', error);
      return [];
    }
  }

  // Update transaction status (useful for confirming transactions)
  static async updateTransactionStatus(txHash: string, status: 'confirmed' | 'failed'): Promise<void> {
    try {
      const { error } = await supabase
        .from('transactions')
        .update({ status })
        .eq('tx_hash', txHash);

      if (error) console.error('Error updating transaction status:', error);
    } catch (error) {
      console.error('Error updating transaction status:', error);
    }
  }
}


// const encryptedPrivateKey = "U2FsdGVkX1/2NYL6NyX29uY93WCv7LuiEYT1KIP99gPUUwmD5qx0mKZWH9mWzWMQgDOo5lQ6R5P3GGZj/Ogz1AP0YeJ943uc/Zjo+bsayTWoSEEKw/H5mXMIFE9Btxl5";

// // Decrypt using your encryption key
// const decryptedPrivateKey = CryptoJS.AES.decrypt(encryptedPrivateKey, CONFIG.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);

// console.log('Decrypted private key:', decryptedPrivateKey);