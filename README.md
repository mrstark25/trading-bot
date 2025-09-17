# Simple Crypto Trading Bot

A minimal Telegram bot for trading on Base chain via Uniswap V3.

## Features

- 🔐 Auto wallet creation
- 🔍 Token scanning by contract address  
- 💱 Buy/sell tokens with ETH
- 📊 Portfolio tracking
- 📋 Transaction history

## Setup

1. **Install dependencies**
```bash
npm install
```

2. **Setup environment**
```bash
cp .env.example .env
# Fill in your values
```

3. **Setup Supabase**
- Create new project at supabase.com
- Run the SQL in `supabase/schema.sql`
- Get your URL and service key

4. **Get Telegram Bot Token**
- Message @BotFather on Telegram
- Create new bot and get token

5. **Run**
```bash
# Development
npm run dev

# Production  
npm run build
npm start
```

## Usage

1. Start the bot: `/start`
2. Send any Base token contract address
3. Click Buy/Sell and enter amount
4. Confirm transaction

## Environment Variables

- `BOT_TOKEN` - From @BotFather
- `SUPABASE_URL` - Your Supabase project URL  
- `SUPABASE_KEY` - Service role key
- `ENCRYPTION_KEY` – 32+ character secret for encrypting private keys  

  Generate one using:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

- `BASE_RPC` - Base RPC endpoint (optional)

## Security

- Private keys are AES encrypted in database
- Never share your encryption key
- Bot manages all transactions automatically