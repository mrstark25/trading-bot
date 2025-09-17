import { ethers } from 'ethers';
import { CONFIG } from './config';

const provider = new ethers.JsonRpcProvider(CONFIG.BASE_RPC);

// -------------------- ABIs --------------------
const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
];

const WETH_ABI = [
  'function deposit() payable',
  'function withdraw(uint wad)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
];

const SWAP_ROUTER_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)',
  'function refundETH() external payable',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) external payable',
  'function multicall(bytes[] calldata data) external payable returns (bytes[] memory results)'
];

const UNISWAP_V3_FACTORY_ABI = [
  'function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)'
];

const QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut)',
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)'
];

// -------------------- Wallet Class --------------------
export class Wallet {
  static parseEtherSafe(amount: string) {
    return ethers.parseEther(amount);
  }

  static async getTokenInfo(tokenAddress: string) {
    try {
      const c = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
      const [name, symbol, decimals] = await Promise.all([
        c.name(),
        c.symbol(),
        c.decimals(),
      ]);
      return { name, symbol, decimals: Number(decimals) };
    } catch (e) {
      console.error('getTokenInfo failed:', e);
      return null;
    }
  }

  // Find the best pool for a trading pair
  static async findPoolForPair(tokenA: string, tokenB: string): Promise<{ fee: number; poolAddress: string } | null> {
    try {
      const factoryAddress = CONFIG.UNISWAP_FACTORY ?? '0x33128a8fC17869897dcE68Ed026d694621f6FDfD';
      const factory = new ethers.Contract(factoryAddress, UNISWAP_V3_FACTORY_ABI, provider);
      
      // Common fee tiers in order of preference
      const fees = [500, 3000, 10000, 100];
      
      for (const fee of fees) {
        try {
          const poolAddress = await factory.getPool(tokenA, tokenB, fee);
          if (poolAddress && poolAddress !== '0x0000000000000000000000000000000000000000') {
            const code = await provider.getCode(poolAddress);
            if (code && code !== '0x') {
              console.log(`Found pool: ${poolAddress} with fee: ${fee}`);
              return { fee, poolAddress };
            }
          }
        } catch (e) {
          continue;
        }
      }
      return null;
    } catch (error) {
      console.error('Pool search error:', error);
      return null;
    }
  }

  // Get ETH balance
  static async getEthBalance(address: string): Promise<string> {
    try {
      const balance = await provider.getBalance(address);
      return ethers.formatEther(balance);
    } catch (error) {
      console.error('Error fetching ETH balance:', error);
      return '0';
    }
  }

  // Get token balance (formatted)
  static async getTokenBalance(tokenAddress: string, walletAddress: string, decimals: number): Promise<string> {
    try {
      const contract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
      const balance = await contract.balanceOf(walletAddress);
      return ethers.formatUnits(balance, decimals);
    } catch (error) {
      console.error('Error getting token balance:', error);
      return '0';
    }
  }

  // Get quote for swap (helps validate trade before executing)
  static async getQuote(tokenIn: string, tokenOut: string, fee: number, amountIn: bigint): Promise<bigint | null> {
    try {
      const quoterAddress = CONFIG.UNISWAP_QUOTER ?? '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a'; // Base Quoter
      const quoter = new ethers.Contract(quoterAddress, QUOTER_ABI, provider);
      
      // Try the struct-based version first (newer quoters)
      try {
        const params = {
          tokenIn,
          tokenOut,
          fee,
          amountIn,
          sqrtPriceLimitX96: 0n
        };
        
        const quote = await quoter.quoteExactInputSingle.staticCall(params);
        return quote;
      } catch (structError) {
        console.log('Struct-based quote failed, trying legacy format...');
        
        // Fallback to legacy parameter format
        const quote = await quoter.quoteExactInputSingle.staticCall(
          tokenIn,
          tokenOut,
          fee,
          amountIn,
          0n // sqrtPriceLimitX96
        );
        
        return quote;
      }
    } catch (error) {
      console.error('Quote failed:', error);
      return null;
    }
  }

  // -------------------- BUY TOKEN (SWAP ROUTER) --------------------
  static async buyToken(
    privateKey: string,
    tokenAddress: string,
    ethAmount: string
  ): Promise<string> {
    const wallet = new ethers.Wallet(privateKey, provider);
    console.log('=== BUY TRADE (SwapRouter) ===');
    console.log('Wallet:', wallet.address);
    console.log('Token:', tokenAddress);
    console.log('ETH Amount:', ethAmount);

    const swapRouterAddress = CONFIG.UNISWAP_ROUTER ?? '0x2626664c2603336E57B271c5C0b26F421741e481';
    const wethAddress = CONFIG.WETH ?? '0x4200000000000000000000000000000000000006';

    const amountIn = this.parseEtherSafe(ethAmount);
    if (amountIn <= 0n) throw new Error('Invalid ETH amount');

    // Minimum trade size check for better success rate
    if (amountIn < ethers.parseEther('0.0005')) {
      console.warn('Very small trade amount detected. Consider using at least 0.0005 ETH for better success rate.');
    }

    // Verify token
    const tokenInfo = await this.getTokenInfo(tokenAddress);
    if (!tokenInfo) throw new Error('Invalid token contract');
    console.log('Token verified:', tokenInfo);

    // Find the best pool
    const pool = await this.findPoolForPair(wethAddress, tokenAddress);
    if (!pool) {
      throw new Error(`No Uniswap V3 pool found for ${tokenInfo.symbol}/WETH pair`);
    }
    console.log('Using pool with fee tier:', pool.fee);

    // Get quote to validate trade (optional)
    console.log('Attempting to get quote...');
    const quote = await this.getQuote(wethAddress, tokenAddress, pool.fee, amountIn);
    if (quote && quote > 0n) {
      console.log('Expected output:', ethers.formatUnits(quote, tokenInfo.decimals), tokenInfo.symbol);
    } else {
      console.log('Quote unavailable - proceeding without quote validation');
    }

    // Check wallet balance
    const ethBalance = await provider.getBalance(wallet.address);
    const gasBuffer = ethers.parseEther('0.001');
    if (ethBalance < amountIn + gasBuffer) {
      throw new Error(`Insufficient ETH balance. Have: ${ethers.formatEther(ethBalance)}, Need: ${ethers.formatEther(amountIn + gasBuffer)}`);
    }

    const swapRouter = new ethers.Contract(swapRouterAddress, SWAP_ROUTER_ABI, wallet);

    // Gas settings
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.gasPrice ?? ethers.parseUnits('1', 'gwei');

    console.log('Gas price:', ethers.formatUnits(gasPrice, 'gwei'), 'gwei');

    try {
      const exactInputSingleParams = {
        tokenIn: wethAddress,
        tokenOut: tokenAddress,
        fee: pool.fee,
        recipient: wallet.address,
        amountIn: amountIn,
        amountOutMinimum: quote ? (quote * 95n) / 100n : 0n, // 5% slippage if quote available
        sqrtPriceLimitX96: 0n
      };

      console.log('SwapRouter Parameters:', {
        tokenIn: exactInputSingleParams.tokenIn,
        tokenOut: exactInputSingleParams.tokenOut,
        fee: exactInputSingleParams.fee,
        recipient: exactInputSingleParams.recipient,
        amountIn: ethers.formatEther(exactInputSingleParams.amountIn),
        amountOutMinimum: ethers.formatUnits(exactInputSingleParams.amountOutMinimum, tokenInfo.decimals),
        sqrtPriceLimitX96: exactInputSingleParams.sqrtPriceLimitX96.toString()
      });

      // Estimate gas
      let gasLimit: bigint;
      try {
        const estimate = await swapRouter.exactInputSingle.estimateGas(exactInputSingleParams, {
          value: amountIn,
          gasPrice,
        });
        gasLimit = estimate + (estimate * 20n) / 100n;
        console.log('Gas estimate successful:', gasLimit.toString());
      } catch (gasError: any) {
        console.warn('Gas estimation failed, using fallback. Error:', gasError?.message || String(gasError));
        gasLimit = 300_000n;
      }

      // Execute the swap
      const swapTx = await swapRouter.exactInputSingle(exactInputSingleParams, {
        value: amountIn,
        gasLimit,
        gasPrice,
      });
      
      console.log('Buy swap submitted:', swapTx.hash);
      const receipt = await swapTx.wait();
      console.log('Buy swap confirmed! Status:', receipt?.status === 1 ? 'SUCCESS' : 'FAILED');
      
      if (receipt?.status !== 1) {
        throw new Error('Buy swap transaction failed');
      }
      
      return swapTx.hash;
    } catch (error: any) {
      console.error('Buy trade failed:', error?.message || String(error));
      throw error;
    }
  }

  // -------------------- SELL TOKEN (SWAP ROUTER) --------------------
  static async sellToken(
    privateKey: string,
    tokenAddress: string,
    amountTokens: string
  ): Promise<string> {
    const wallet = new ethers.Wallet(privateKey, provider);
    console.log('=== SELL TRADE (SwapRouter) ===');
    console.log('Wallet:', wallet.address);
    console.log('Token:', tokenAddress);
    console.log('Token Amount:', amountTokens);

    const swapRouterAddress = CONFIG.UNISWAP_ROUTER ?? '0x2626664c2603336E57B271c5C0b26F421741e481';
    const wethAddress = CONFIG.WETH ?? '0x4200000000000000000000000000000000000006';

    // Get token info
    const tokenInfo = await this.getTokenInfo(tokenAddress);
    if (!tokenInfo) throw new Error('Invalid token contract');
    console.log('Token info:', tokenInfo);

    // Find the best pool
    const pool = await this.findPoolForPair(tokenAddress, wethAddress);
    if (!pool) {
      throw new Error(`No Uniswap V3 pool found for ${tokenInfo.symbol}/WETH pair`);
    }
    console.log('Using pool with fee tier:', pool.fee);

    const token = new ethers.Contract(tokenAddress, ERC20_ABI, wallet);
    const swapRouter = new ethers.Contract(swapRouterAddress, SWAP_ROUTER_ABI, wallet);
    const weth = new ethers.Contract(wethAddress, WETH_ABI, wallet);

    const decimals = tokenInfo.decimals;
    const amountIn = ethers.parseUnits(amountTokens, decimals);

    // Check token balance
    const tokenBalance = await this.getTokenBalance(tokenAddress, wallet.address, decimals);
    if (parseFloat(tokenBalance) < parseFloat(amountTokens)) {
      throw new Error(`Insufficient token balance. Have: ${tokenBalance} ${tokenInfo.symbol}, Need: ${amountTokens}`);
    }

    // Check ETH for gas
    const ethBalance = await provider.getBalance(wallet.address);
    const gasBuffer = ethers.parseEther('0.001');
    if (ethBalance < gasBuffer) {
      throw new Error(`Insufficient ETH for gas fees. Have: ${ethers.formatEther(ethBalance)} ETH, Need: ${ethers.formatEther(gasBuffer)} ETH`);
    }

    // Gas settings
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.gasPrice ?? ethers.parseUnits('1', 'gwei');

    try {
      // Step 1: Approve SwapRouter to spend tokens
      console.log('Step 1: Checking token allowance...');
      const allowance: bigint = await token.allowance(wallet.address, swapRouterAddress);
      if (allowance < amountIn) {
        console.log('Approving SwapRouter for token...');
        const approveTx = await token.approve(swapRouterAddress, amountIn, {
          gasLimit: 100_000n,
          gasPrice,
        });
        await approveTx.wait();
        console.log('Token approve confirmed:', approveTx.hash);
      } else {
        console.log('Token already approved');
      }

      // Step 2: Execute sell swap using SwapRouter
      console.log('Step 2: Executing sell swap...');
      
      // Get quote for slippage calculation
      const quote = await this.getQuote(tokenAddress, wethAddress, pool.fee, amountIn);
      const minAmountOut = quote ? (quote * 95n) / 100n : 0n; // 5% slippage if quote available
      
      // SwapRouter parameters - NO deadline field
      const exactInputSingleParams = {
        tokenIn: tokenAddress,
        tokenOut: wethAddress,
        fee: pool.fee,
        recipient: wallet.address,
        amountIn: amountIn,
        amountOutMinimum: minAmountOut,
        sqrtPriceLimitX96: 0n
      };

      console.log('Sell swap parameters:', {
        tokenIn: exactInputSingleParams.tokenIn,
        tokenOut: exactInputSingleParams.tokenOut,
        fee: exactInputSingleParams.fee,
        recipient: exactInputSingleParams.recipient,
        amountIn: ethers.formatUnits(exactInputSingleParams.amountIn, decimals) + ` ${tokenInfo.symbol}`,
        amountOutMinimum: ethers.formatEther(exactInputSingleParams.amountOutMinimum) + ' WETH',
        sqrtPriceLimitX96: exactInputSingleParams.sqrtPriceLimitX96.toString()
      });

      let gasLimit: bigint;
      try {
        const estimate = await swapRouter.exactInputSingle.estimateGas(exactInputSingleParams, {
          gasPrice,
        });
        gasLimit = estimate + (estimate * 20n) / 100n;
        console.log('Gas estimate:', gasLimit.toString());
      } catch (gasError) {
        console.warn('Gas estimation failed, using fallback:', gasError);
        gasLimit = 300_000n;
      }

      const swapTx = await swapRouter.exactInputSingle(exactInputSingleParams, {
        gasLimit,
        gasPrice,
      });
      
      console.log('Sell swap submitted:', swapTx.hash);
      const receipt = await swapTx.wait();
      console.log('Sell swap confirmed! Status:', receipt?.status === 1 ? 'SUCCESS' : 'FAILED');
      
      if (receipt?.status !== 1) {
        throw new Error('Sell swap transaction failed');
      }

      // Step 3: Unwrap WETH to ETH using direct WETH contract
      console.log('Step 3: Checking WETH balance to unwrap...');
      const wethBalance = await weth.balanceOf(wallet.address);
      
      if (wethBalance > 0n) {
        console.log(`Unwrapping ${ethers.formatEther(wethBalance)} WETH to ETH...`);
        
        try {
          // Use WETH contract directly
          const unwrapTx = await weth.withdraw(wethBalance, {
            gasLimit: 100_000n,
            gasPrice,
          });
          
          const unwrapReceipt = await unwrapTx.wait();
          console.log('WETH unwrap confirmed:', unwrapReceipt?.status === 1 ? 'SUCCESS' : 'FAILED');
          
          if (unwrapReceipt?.status !== 1) {
            console.warn('WETH unwrap failed, WETH remains in wallet');
          }
        } catch (unwrapError) {
          // console.warn('WETH unwrap failed:', unwrapError.message);
          console.warn('WETH remains in wallet as WETH tokens');
        }
      } else {
        console.log('No WETH balance to unwrap');
      }

      return swapTx.hash;
    } catch (error: any) {
      console.error('Sell trade failed:', error?.message || String(error));
      throw error;
    }
  }

  // -------------------- UTILS --------------------
  static async testConnection() {
    try {
      const net = await provider.getNetwork();
      console.log('Connected to network:', {
        name: net.name,
        chainId: net.chainId.toString(),
        isBase: net.chainId === 8453n
      });
      return net.chainId === 8453n;
    } catch (error) {
      console.error('Connection test failed:', error);
      return false;
    }
  }

  static async debugToken(tokenAddress: string) {
    console.log('=== TOKEN DEBUG ===');
    console.log('Address:', tokenAddress);
    
    try {
      const code = await provider.getCode(tokenAddress);
      console.log('Is contract:', code !== '0x');
      
      const info = await this.getTokenInfo(tokenAddress);
      console.log('Token info:', info);
      
      const wethAddress = CONFIG.WETH ?? '0x4200000000000000000000000000000000000006';
      const pool = await this.findPoolForPair(wethAddress, tokenAddress);
      console.log('Pool found:', pool);
      
      // Test quote
      if (pool && info) {
        const testAmount = ethers.parseEther('0.001');
        const quote = await this.getQuote(wethAddress, tokenAddress, pool.fee, testAmount);
        if (quote) {
          console.log('Quote test (0.001 ETH):', ethers.formatUnits(quote, info.decimals), info.symbol);
        }
      }
      
      return { isContract: code !== '0x', tokenInfo: info, pool };
    } catch (error) {
      console.error('Debug error:', error);
      return null;
    }
  }

  static isValidAddress(address: string): boolean {
    return ethers.isAddress(address);
  }

  static generate() {
    const wallet = ethers.Wallet.createRandom();
    return { 
      address: wallet.address, 
      privateKey: wallet.privateKey,
      mnemonic: wallet.mnemonic?.phrase
    };
  }

  static async waitForTransaction(txHash: string, confirmations: number = 1): Promise<boolean> {
    try {
      const receipt = await provider.waitForTransaction(txHash, confirmations);
      return receipt?.status === 1;
    } catch (error) {
      console.error('Transaction wait failed:', error);
      return false;
    }
  }
}