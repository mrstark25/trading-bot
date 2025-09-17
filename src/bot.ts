import { Bot, InlineKeyboard } from 'grammy';
import { ethers } from 'ethers';
import { CONFIG } from './config';
import { Database } from './database';
import { Wallet } from './wallet';
import { TokenAPI } from './external';
import { BotContext } from './types';

const bot = new Bot<BotContext>(CONFIG.BOT_TOKEN);

// Session middleware (simple in-memory)
const sessions = new Map<number, any>();

bot.use(async (ctx, next) => {
  if (ctx.from?.id) {
    ctx.session = sessions.get(ctx.from.id) || {};
  }
  await next();
  if (ctx.from?.id) {
    sessions.set(ctx.from.id, ctx.session);
  }
});

// Auth middleware - Updated to give wallet options
// Simple auth middleware - no redirects
bot.use(async (ctx, next) => {
  if (!ctx.from?.id) return;

  // Get user if exists, but don't block if they don't exist
  const user = await Database.getUser(ctx.from.id);
  if (user) {
    ctx.user = user;
  }

  // Always continue - let individual handlers decide what to do
  await next();
});

// Updated /start command with wallet options
bot.command('start', async (ctx) => {
  if (!ctx.from?.id) return;

  const existingUser = await Database.getUser(ctx.from.id);
  
  if (existingUser) {
    // User already has wallet - show dashboard
    const balance = await Wallet.getEthBalance(existingUser.wallet_address);
    
    await ctx.reply(
      `🚀 **Welcome back!**\n\n` +
      `💳 Wallet: \`${existingUser.wallet_address}\`\n` +
      `💰 Balance: ${parseFloat(balance).toFixed(4)} ETH\n\n` +
      `Send a token contract address to scan and trade!`,
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('📊 Portfolio', 'portfolio')
          .text('📋 History', 'history')
          .row()
          .text('🔄 Change Wallet', 'change_wallet')
      }
    );
    return;
  }

  // New user - show wallet setup options
  await ctx.reply(
    `🎉 **Welcome to Crypto Trading Bot!**\n\n` +
    `To get started, you need a Base chain wallet. Choose an option:`,
    {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🆕 Create New Wallet', 'create_wallet')
        .row()
        .text('📥 Import Existing Wallet', 'import_wallet')
    }
  );
});

// Portfolio command
bot.command('portfolio', async (ctx) => {
  if (!ctx.user) return;

  const holdings = await Database.getUserHoldings(ctx.user.id);
  const ethBalance = await Wallet.getEthBalance(ctx.user.wallet_address);

  let message = `📊 **Your Portfolio**\n\n`;
  message += `💰 ETH: ${parseFloat(ethBalance).toFixed(4)} ETH\n\n`;

  if (holdings.length === 0) {
    message += `No token holdings found.`;
  } else {
    for (const holding of holdings) {
      message += `**${holding.symbol}**\n`;
      message += `Amount: ${holding.balance.toFixed(6)}\n`;
      message += `Invested: ${holding.invested.toFixed(4)} ETH\n\n`;
    }
  }

  await ctx.reply(message, { parse_mode: 'Markdown' });
});

// Callback for creating new wallet
bot.callbackQuery('create_wallet', async (ctx) => {
  if (!ctx.from?.id) return;

  try {
    const wallet = Wallet.generate();
    const user = await Database.createUser(
      ctx.from.id,
      ctx.from.username || '',
      wallet.address,
      wallet.privateKey
    );

    await ctx.editMessageText(
      `✅ **Wallet Created Successfully!**\n\n` +
      `💳 **Address:**\n\`${wallet.address}\`\n\n` +
      `💰 **Balance:** 0 ETH\n\n` +
      `🔒 **Security:** Your private key is encrypted and stored securely.\n\n` +
      `📤 **To fund your wallet:** Send ETH to the address above from any external wallet.\n\n` +
      `Ready to start trading! Send me any Base token contract address.`,
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('📊 Portfolio', 'portfolio')
          .text('💳 Wallet Info', 'wallet_info')
      }
    );

    // Set user context for future requests
    ctx.user = user;

  } catch (error) {
    await ctx.editMessageText('❌ Error creating wallet. Please try again.');
  }

  await ctx.answerCallbackQuery();
});

// Callback for importing existing wallet
bot.callbackQuery('import_wallet', async (ctx) => {
  ctx.session.waitingFor = { action: 'private_key' };
  
  await ctx.editMessageText(
    `🔐 **Import Your Wallet**\n\n` +
    `Please send your private key to import your existing wallet.\n\n` +
    `⚠️ **Security Notice:**\n` +
    `• Your private key will be encrypted immediately\n` +
    `• Delete your message after sending\n` +
    `• Only use this in a private chat\n\n` +
    `📝 Send your private key now (with or without 0x prefix):`,
    { 
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('❌ Cancel', 'cancel_import')
    }
  );

  await ctx.answerCallbackQuery();
});

// Change wallet option for existing users
bot.callbackQuery('change_wallet', async (ctx) => {
  await ctx.editMessageText(
    `🔄 **Change Wallet**\n\n` +
    `⚠️ **Warning:** This will replace your current wallet. Make sure to backup your current private key if needed.\n\n` +
    `Choose an option:`,
    {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🆕 Create New Wallet', 'create_new_replace')
        .row()
        .text('📥 Import Different Wallet', 'import_wallet')
        .row()
        .text('❌ Cancel', 'cancel_change')
    }
  );

  await ctx.answerCallbackQuery();
});

// Create new wallet (replacing existing)
bot.callbackQuery('create_new_replace', async (ctx) => {
  if (!ctx.from?.id || !ctx.user) return;

  try {
    const wallet = Wallet.generate();
    
    // Update existing user's wallet
    await Database.updateUserWallet(ctx.user.id, wallet.address, wallet.privateKey);

    await ctx.editMessageText(
      `✅ **New Wallet Created!**\n\n` +
      `💳 **New Address:**\n\`${wallet.address}\`\n\n` +
      `💰 **Balance:** 0 ETH\n\n` +
      `🔄 **Your wallet has been replaced.** Fund this new address to start trading.`,
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('📊 Portfolio', 'portfolio')
          .text('💳 Wallet Info', 'wallet_info')
      }
    );

    // Update context
    ctx.user.wallet_address = wallet.address;

  } catch (error) {
    await ctx.editMessageText('❌ Error creating new wallet. Please try again.');
  }

  await ctx.answerCallbackQuery();
});

// Cancel import process
bot.callbackQuery('cancel_import', async (ctx) => {
  delete ctx.session.waitingFor;
  
  await ctx.editMessageText(
    `❌ **Import Cancelled**\n\n` +
    `Choose how to set up your wallet:`,
    {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🆕 Create New Wallet', 'create_wallet')
        .row()
        .text('📥 Import Existing Wallet', 'import_wallet')
    }
  );

  await ctx.answerCallbackQuery();
});

// Cancel wallet change
bot.callbackQuery('cancel_change', async (ctx) => {
  await ctx.editMessageText('❌ Wallet change cancelled.');
  await ctx.answerCallbackQuery();
});

// Wallet info command
bot.callbackQuery('wallet_info', async (ctx) => {
  if (!ctx.user) return;

  const balance = await Wallet.getEthBalance(ctx.user.wallet_address);

  await ctx.editMessageText(
    `💳 **Wallet Information**\n\n` +
    `**Address:**\n\`${ctx.user.wallet_address}\`\n\n` +
    `**ETH Balance:** ${parseFloat(balance).toFixed(6)} ETH\n\n` +
    `**Network:** Base Chain\n\n` +
    `To fund your wallet, send ETH to the address above.`,
    {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🔄 Refresh Balance', 'wallet_info')
        .row()
        .text('📊 Portfolio', 'portfolio')
        .text('⬅️ Back', 'back_to_main')
    }
  );

  await ctx.answerCallbackQuery();
});

bot.callbackQuery('back_to_main', async (ctx) => {
  if (!ctx.user) return;

  const balance = await Wallet.getEthBalance(ctx.user.wallet_address);
  
  await ctx.editMessageText(
    `🚀 **Crypto Trading Bot**\n\n` +
    `💳 Wallet: \`${ctx.user.wallet_address.slice(0, 10)}...${ctx.user.wallet_address.slice(-6)}\`\n` +
    `💰 Balance: ${parseFloat(balance).toFixed(4)} ETH\n\n` +
    `Send a token contract address to scan and trade!`,
    {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('📊 Portfolio', 'portfolio')
        .text('📋 History', 'history')
        .row()
        .text('💳 Wallet Info', 'wallet_info')
    }
  );

  await ctx.answerCallbackQuery();
});

// Function to handle private key import
async function handlePrivateKeyImport(ctx: BotContext, privateKeyInput: string) {
  if (!ctx.from?.id) return;

  try {
    // Clean the private key input
    let privateKey = privateKeyInput.trim();
    if (privateKey.startsWith('0x')) {
      privateKey = privateKey.slice(2);
    }

    // Validate private key format (64 hex characters)
    if (!/^[a-fA-F0-9]{64}$/.test(privateKey)) {
      await ctx.reply('❌ Invalid private key format. Please check and try again.');
      return;
    }

    // Add 0x prefix for ethers
    privateKey = '0x' + privateKey;

    // Test if private key is valid by creating wallet
    const testWallet = new ethers.Wallet(privateKey);
    const walletAddress = testWallet.address;

    // Check if this wallet is already imported by another user
    const existingUser = await Database.getUserByWalletAddress(walletAddress);
    if (existingUser && existingUser.telegram_id !== ctx.from.id) {
      await ctx.reply('❌ This wallet is already imported by another user.');
      return;
    }

    // Get current balance
    const balance = await Wallet.getEthBalance(walletAddress);

    // Create user with imported wallet
    const user = await Database.createUser(
      ctx.from.id,
      ctx.from.username || '',
      walletAddress,
      privateKey
    );

    ctx.user = user;
    delete ctx.session.waitingFor;

    await ctx.reply(
      `✅ **Wallet Imported Successfully!**\n\n` +
      `💳 **Address:**\n\`${walletAddress}\`\n\n` +
      `💰 **Current Balance:** ${parseFloat(balance).toFixed(4)} ETH\n\n` +
      `🔒 **Security:** Your private key is now encrypted and stored securely.\n\n` +
      `Ready to trade! Send me any Base token contract address.`,
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('📊 Portfolio', 'portfolio')
          .text('💳 Wallet Info', 'wallet_info')
      }
    );

    // Delete the user's message containing private key for security
    try {
      await ctx.api.deleteMessage(ctx.chat!.id, ctx.message!.message_id);
    } catch (error) {
      // Ignore if we can't delete (might be in a group or old message)
    }

  } catch (error) {
    console.error('Import error:', error);
    await ctx.reply(
      `❌ **Import Failed**\n\n` +
      `Please check that your private key is correct and try again.\n\n` +
      `The private key should be 64 characters (without 0x prefix) or 66 characters (with 0x prefix).`
    );
  }
}

// Text message handler
bot.on('message:text', async (ctx) => {
  const text = ctx.message.text;

  // Handle private key import
  if (ctx.session.waitingFor?.action === 'private_key') {
    await handlePrivateKeyImport(ctx, text);
    return;
  }

  // Handle trade amounts
  if (ctx.session.waitingFor) {
    const { action, tokenAddress } = ctx.session.waitingFor;
    
    if (action === 'buy_amount') {
      try {
        const amount = parseFloat(text);
        if (amount <= 0) throw new Error('Invalid amount');

        ctx.session.trade = { tokenAddress, type: 'buy', amount: amount.toString() };
        delete ctx.session.waitingFor;

        const token = await Database.getToken(tokenAddress);
        
        await ctx.reply(
          `✅ **Confirm Buy**\n\n` +
          `Token: ${token?.symbol}\n` +
          `Amount: ${amount} ETH\n\n` +
          `Confirm this trade?`,
          {
            parse_mode: 'Markdown',
            reply_markup: new InlineKeyboard()
              .text('✅ Confirm', 'confirm_trade')
              .text('❌ Cancel', 'cancel_trade')
          }
        );
      } catch {
        await ctx.reply('❌ Invalid amount. Please enter a valid number.');
      }
      return;
    }

    if (action === 'sell_amount') {
      try {
        const amount = text === 'all' ? ctx.session.maxBalance : parseFloat(text);
        if (amount <= 0) throw new Error('Invalid amount');

        ctx.session.trade = { tokenAddress, type: 'sell', amount: amount.toString() };
        delete ctx.session.waitingFor;

        const token = await Database.getToken(tokenAddress);
        
        await ctx.reply(
          `✅ **Confirm Sell**\n\n` +
          `Token: ${token?.symbol}\n` +
          `Amount: ${amount} tokens\n\n` +
          `Confirm this trade?`,
          {
            parse_mode: 'Markdown',
            reply_markup: new InlineKeyboard()
              .text('✅ Confirm', 'confirm_trade')
              .text('❌ Cancel', 'cancel_trade')
          }
        );
      } catch {
        await ctx.reply('❌ Invalid amount. Please enter a valid number or "all".');
      }
      return;
    }
  }

  // Check if it's a token address
  if (Wallet.isValidAddress(text)) {
    const loading = await ctx.reply('🔍 Scanning token...');

    try {
      // Get token info from contract
      const contractInfo = await Wallet.getTokenInfo(text);
      if (!contractInfo) {
        await ctx.api.editMessageText(ctx.chat!.id, loading.message_id, '❌ Invalid token contract.');
        return;
      }

      // Get market data
      const marketData = await TokenAPI.getTokenInfo(text);
      
      // Save token to database
      await Database.saveToken(
        text,
        contractInfo.symbol,
        contractInfo.name,
        contractInfo.decimals,
        marketData?.price
      );

      let message = `🔍 **Token Info**\n\n`;
      message += `**${contractInfo.name}** (${contractInfo.symbol})\n`;
      message += `Contract: \`${text}\`\n\n`;
      
      if (marketData) {
        message += `💰 Price: $${marketData.price.toFixed(6)}\n`;
        if (marketData.priceChange24h) {
          const emoji = marketData.priceChange24h >= 0 ? '📈' : '📉';
          message += `📊 24h: ${emoji} ${marketData.priceChange24h.toFixed(2)}%\n`;
        }
        if (marketData.liquidity) {
          message += `💧 Liquidity: $${marketData.liquidity.toLocaleString()}\n`;
        }
      }

      await ctx.api.editMessageText(
        ctx.chat!.id,
        loading.message_id,
        message,
        {
          parse_mode: 'Markdown',
          reply_markup: new InlineKeyboard()
            .text('🟢 Buy', `buy_${text}`)
            .text('🔴 Sell', `sell_${text}`)
            .row()
            .text('🔄 Refresh', `scan_${text}`)
        }
      );

    } catch (error) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        loading.message_id,
        '❌ Error scanning token. Please try again.'
      );
    }
  }
});

// Trading callback queries
bot.callbackQuery(/^buy_(.+)$/, async (ctx) => {
  const tokenAddress = ctx.match[1];
  ctx.session.waitingFor = { action: 'buy_amount', tokenAddress };
  
  await ctx.reply('💰 Enter the amount of ETH you want to spend:');
  await ctx.answerCallbackQuery();
});

bot.callbackQuery(/^sell_(.+)$/, async (ctx) => {
  if (!ctx.user) return;

  const tokenAddress = ctx.match[1];
  const token = await Database.getToken(tokenAddress);
  
  if (!token) {
    await ctx.answerCallbackQuery('Token not found');
    return;
  }

  const balance = await Wallet.getTokenBalance(tokenAddress, ctx.user.wallet_address, token.decimals);
  
  if (parseFloat(balance) === 0) {
    await ctx.answerCallbackQuery('You have no tokens to sell');
    return;
  }

  ctx.session.waitingFor = { action: 'sell_amount', tokenAddress };
  ctx.session.maxBalance = balance;
  
  await ctx.reply(
    `💸 **Sell ${token.symbol}**\n\n` +
    `Your balance: ${parseFloat(balance).toFixed(6)} ${token.symbol}\n\n` +
    `Enter amount to sell (or "all"):`,
    { parse_mode: 'Markdown' }
  );
  await ctx.answerCallbackQuery();
});

bot.callbackQuery(/^scan_(.+)$/, async (ctx) => {
  const tokenAddress = ctx.match[1];
  
  try {
    // Get updated token info
    const contractInfo = await Wallet.getTokenInfo(tokenAddress);
    if (!contractInfo) {
      await ctx.answerCallbackQuery('❌ Invalid token contract');
      return;
    }

    const marketData = await TokenAPI.getTokenInfo(tokenAddress);
    
    // Update token in database
    await Database.saveToken(
      tokenAddress,
      contractInfo.symbol,
      contractInfo.name,
      contractInfo.decimals,
      marketData?.price
    );

    let message = `🔍 **Token Info** (Updated)\n\n`;
    message += `**${contractInfo.name}** (${contractInfo.symbol})\n`;
    message += `Contract: \`${tokenAddress}\`\n\n`;
    
    if (marketData) {
      message += `💰 Price: $${marketData.price.toFixed(6)}\n`;
      if (marketData.priceChange24h) {
        const emoji = marketData.priceChange24h >= 0 ? '📈' : '📉';
        message += `📊 24h: ${emoji} ${marketData.priceChange24h.toFixed(2)}%\n`;
      }
      if (marketData.liquidity) {
        message += `💧 Liquidity: $${marketData.liquidity.toLocaleString()}\n`;
      }
    }

    await ctx.editMessageText(message, {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🟢 Buy', `buy_${tokenAddress}`)
        .text('🔴 Sell', `sell_${tokenAddress}`)
        .row()
        .text('🔄 Refresh', `scan_${tokenAddress}`)
    });

  } catch (error) {
    await ctx.answerCallbackQuery('❌ Error refreshing token info');
  }

  await ctx.answerCallbackQuery();
});

bot.callbackQuery('confirm_trade', async (ctx) => {
  if (!ctx.user || !ctx.session.trade) return;

  const { tokenAddress, type, amount } = ctx.session.trade;
  
  await ctx.editMessageText('⏳ Processing trade...');

  try {
    const privateKey = await Database.getPrivateKey(ctx.user.id);
    const token = await Database.getToken(tokenAddress);
    if (!token) throw new Error('Token not found');

    let txHash: string;

    if (type === 'buy') {
      txHash = await Wallet.buyToken(privateKey, tokenAddress, amount);
    } else {
      txHash = await Wallet.sellToken(privateKey, tokenAddress, amount);
    }

    // Save transaction as pending first
    await Database.saveTransaction(
      ctx.user.id,
      token.id,
      type,
      amount,
      type === 'buy' ? amount : '0',
      txHash
    );

    // Wait for transaction confirmation on blockchain
    const confirmed = await Wallet.waitForTransaction(txHash);
    
    if (confirmed) {
      // Update database to confirmed status
      await Database.confirmTransaction(txHash);
      
      await ctx.editMessageText(
        `✅ **Trade Completed Successfully!**\n\n` +
        `Type: ${type.toUpperCase()}\n` +
        `Token: ${token.symbol}\n` +
        `Amount: ${amount} ${type === 'buy' ? 'ETH' : token.symbol}\n\n` +
        `📋 Transaction: \`${txHash}\`\n\n` +
        `🎉 Your trade has been confirmed on-chain!`,
        { 
          parse_mode: 'Markdown',
          reply_markup: new InlineKeyboard()
            .text('📊 View Portfolio', 'portfolio')
            .text('📋 Transaction History', 'history')
            .row()
            .text('🔄 Trade Again', `scan_${tokenAddress}`)
        }
      );
    } else {
      // Transaction failed
      await Database.updateTransactionStatus(txHash, 'failed');
      throw new Error('Transaction failed to confirm on blockchain');
    }

    delete ctx.session.trade;

  } catch (error) {
    await ctx.editMessageText(
      `❌ **Trade Failed**\n\n` +
      `Error: ${error instanceof Error ? error.message : 'Unknown error'}\n\n` +
      `Please try again or contact support if the issue persists.`,
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('🔄 Try Again', `scan_${tokenAddress}`)
          .text('📊 Portfolio', 'portfolio')
      }
    );
  }

  await ctx.answerCallbackQuery();
});

bot.callbackQuery('cancel_trade', async (ctx) => {
  delete ctx.session.trade;
  delete ctx.session.waitingFor;
  await ctx.editMessageText('❌ Trade cancelled.');
  await ctx.answerCallbackQuery();
});

bot.callbackQuery('portfolio', async (ctx) => {
  if (!ctx.user) return;

  try {
    const ethBalance = await Wallet.getEthBalance(ctx.user.wallet_address);
    
    // Get all tokens user has traded to check on-chain balances
    const allUserTokens = await Database.getAllUserTokens(ctx.user.id);
    
    let message = `📊 **Your Portfolio**\n\n`;
    message += `💰 ETH: ${parseFloat(ethBalance).toFixed(4)} ETH\n\n`;

    if (allUserTokens.length > 0) {
      message += `**Token Holdings:**\n\n`;
      
      let hasTokens = false;
      
      for (const token of allUserTokens) {
        try {
          // Get ACTUAL on-chain balance (this is the truth)
          const onChainBalance = await Wallet.getTokenBalance(
            token.contract_address,
            ctx.user.wallet_address,
            token.decimals
          );
          
          const actualBalance = parseFloat(onChainBalance);
          
          // Only show tokens with meaningful balances
          if (actualBalance > 0.000001) {
            message += `**${token.symbol}**\n`;
            message += `Balance: ${actualBalance.toFixed(6)}\n`;
            message += `Contract: \`${token.contract_address.slice(0, 8)}...${token.contract_address.slice(-6)}\`\n\n`;
            hasTokens = true;
          }
        } catch (error) {
          console.error(`Error getting balance for ${token.symbol}:`, error);
          // Skip tokens that fail balance check
          continue;
        }
      }
      
      if (!hasTokens) {
        message += `No token holdings found.`;
      }
    } else {
      message += `No token holdings found.`;
    }

    message += `\n🕒 Updated: ${new Date().toLocaleTimeString()}`;

    await ctx.editMessageText(message, { 
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('🔄 Refresh', 'portfolio')
        .text('⬅️ Back', 'back_to_main')
    });

  } catch (error) {
    console.error('Portfolio error:', error);
    await ctx.answerCallbackQuery('❌ Error loading portfolio');
    return;
  }
  
  await ctx.answerCallbackQuery();
});

bot.callbackQuery('history', async (ctx) => {
  if (!ctx.user) return;

  const transactions = await Database.getUserTransactions(ctx.user.id, 10);
  
  let message = `📋 **Transaction History**\n\n`;
  
  if (transactions.length === 0) {
    message += `No transactions found.`;
  } else {
    for (const tx of transactions) {
      const emoji = tx.type === 'buy' ? '🟢' : '🔴';
      const status = tx.status === 'confirmed' ? '✅' : 
                    tx.status === 'failed' ? '❌' : '⏳';
      
      message += `${emoji} ${tx.type.toUpperCase()} ${(tx as any).tokens?.symbol} ${status}\n`;
      message += `Amount: ${parseFloat(tx.amount_tokens).toFixed(4)}\n`;
      message += `Date: ${new Date(tx.created_at).toLocaleDateString()}\n\n`;
    }
  }

  await ctx.editMessageText(message, { 
    parse_mode: 'Markdown',
    reply_markup: new InlineKeyboard()
      .text('🔄 Refresh', 'history')
      .text('⬅️ Back', 'back_to_main')
  });
  await ctx.answerCallbackQuery();
});

// Error handling
bot.catch((err) => {
  console.error('Bot error:', err);
});

// Start bot
console.log('🚀 Starting bot...');
bot.start();