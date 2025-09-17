import axios from 'axios';

export class TokenAPI {
  // Fixed DexScreener API call with better error handling
  static async getTokenInfo(tokenAddress: string) {
    try {
      console.log('Fetching token info for:', tokenAddress);
      
      // Try DexScreener first
      const dexScreenerInfo = await this.getDexScreenerInfo(tokenAddress);
      if (dexScreenerInfo) {
        console.log('DexScreener info found:', dexScreenerInfo);
        return dexScreenerInfo;
      }

      // Fallback to CoinGecko
      console.log('Trying CoinGecko as fallback...');
      const coinGeckoInfo = await this.getCoinGeckoInfo(tokenAddress);
      if (coinGeckoInfo) {
        console.log('CoinGecko info found:', coinGeckoInfo);
        return coinGeckoInfo;
      }

      console.log('No market data found, returning basic info');
      return {
        symbol: 'UNKNOWN',
        name: 'Unknown Token',
        price: 0,
        priceChange24h: undefined,
        marketCap: undefined,
        liquidity: undefined,
        volume24h: undefined,
      };

    } catch (error) {
      console.error('TokenAPI.getTokenInfo error:', error);
      return null;
    }
  }

  // DexScreener API with timeout and retry
  static async getDexScreenerInfo(tokenAddress: string) {
    try {
      const url = `https://api.dexscreener.com/latest/dex/tokens/${tokenAddress.toLowerCase()}`;
      console.log('DexScreener URL:', url);

      const response = await axios.get(url, {
        timeout: 15000,
        headers: {
          'User-Agent': 'TelegramBot/1.0',
        },
      });

      console.log('DexScreener response status:', response.status);

      if (!response.data || !response.data.pairs) {
        console.log('No pairs data from DexScreener');
        return null;
      }

      // Filter for Base chain pairs with good liquidity
      const basePairs = response.data.pairs.filter((pair: any) => {
        return pair.chainId === 'base' && 
               pair.liquidity && 
               pair.liquidity.usd > 100; // At least $100 liquidity
      });

      if (basePairs.length === 0) {
        console.log('No Base pairs found with sufficient liquidity');
        return null;
      }

      // Get the pair with highest liquidity
      const bestPair = basePairs.reduce((prev: any, current: any) => 
        (current.liquidity?.usd > prev.liquidity?.usd) ? current : prev
      );

      console.log('Best pair found:', {
        pairAddress: bestPair.pairAddress,
        liquidity: bestPair.liquidity?.usd,
        price: bestPair.priceUsd,
      });

      // Determine which token is the one we're looking for
      const isBaseToken = bestPair.baseToken.address.toLowerCase() === tokenAddress.toLowerCase();
      const token = isBaseToken ? bestPair.baseToken : bestPair.quoteToken;

      return {
        symbol: token.symbol || 'UNKNOWN',
        name: token.name || 'Unknown Token',
        price: parseFloat(bestPair.priceUsd) || 0,
        priceChange24h: bestPair.priceChange?.h24,
        marketCap: bestPair.marketCap,
        liquidity: bestPair.liquidity?.usd,
        volume24h: bestPair.volume?.h24,
      };

    } catch (error) {
      console.error('DexScreener API error:', error);
      return null;
    }
  }

  // CoinGecko fallback
  static async getCoinGeckoInfo(tokenAddress: string) {
    try {
      const url = `https://api.coingecko.com/api/v3/coins/base/contract/${tokenAddress.toLowerCase()}`;
      console.log('CoinGecko URL:', url);

      const response = await axios.get(url, {
        timeout: 10000,
        headers: {
          'User-Agent': 'TelegramBot/1.0',
        },
      });

      const data = response.data;

      return {
        symbol: data.symbol?.toUpperCase() || 'UNKNOWN',
        name: data.name || 'Unknown Token',
        price: data.market_data?.current_price?.usd || 0,
        priceChange24h: data.market_data?.price_change_percentage_24h,
        marketCap: data.market_data?.market_cap?.usd,
        liquidity: undefined,
        volume24h: data.market_data?.total_volume?.usd,
      };

    } catch (error) {
      console.error('CoinGecko API error:', error);
      return null;
    }
  }

  // Get ETH price
  static async getEthPrice(): Promise<number> {
    try {
      const response = await axios.get(
        'https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd',
        { timeout: 5000 }
      );
      return response.data.ethereum?.usd || 0;
    } catch (error) {
      console.error('ETH price error:', error);
      return 0;
    }
  }
}