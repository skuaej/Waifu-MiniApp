# Waifu Telegram Mini App

An **independent** Telegram Mini App project. It does not modify or merge into the original bot repository.

## Stack
- Node.js 20 + Express API
- MongoDB
- Telegram Web App SDK and server-side `initData` verification
- Static frontend in `public/`

## Run locally
1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env`.
3. Set `TELEGRAM_BOT_TOKEN`, `MONGODB_URI`, and `MONGODB_DB`.
4. Run `npm install`, then `npm start`.
5. Open through the Telegram bot's configured Mini App button. Direct browser use is intentionally not authenticated.

## Existing bot database
The starter reads these existing collections without changing their documents:
- `anime_characters_lol`
- `user_collection_lmaoooo`
- `p2p_listings`

The current implementation assumes common fields and is a **schema-integration starter**, not a verified drop-in integration. Confirm actual document shapes and indexes before enabling writes or purchases.

New app-owned collections:
- `waifu_daily_deals`
- `waifu_daily_requests`
- `waifu_app_config`

Do not give the Mini App direct database credentials. Only the backend should access MongoDB.

## Security
- Telegram `initData` is validated server-side, including signature and age.
- Never commit `.env`, bot tokens, API keys, MongoDB URIs, or personal access tokens.
- Rotate any credentials previously pasted into chats.
- Add rate limits, audit logs, and atomic balance/ownership transactions before enabling marketplace purchases, deal submissions, or game rewards.

## Current scope
Included: Telegram authentication middleware, health route, read endpoints for the existing collections, daily deal/request read endpoints, creator-only request close endpoint, configurable event/rarity filter values, and a responsive dark UI shell.

Not yet implemented: create/edit deal and request flows, actual marketplace purchase/sale transaction, full schema mapping, Offers workflow, playable games, server-enforced 100-coin daily game cap, and automatic expiry/index jobs. These need to be completed and tested against the real bot schema before production use.

## Deploy on Render (single service)
1. Create a new **Web Service** from `skuaej/Waifu-MiniApp`.
2. Choose the Node runtime and the free instance if available.
3. Build command: `npm install`
4. Start command: `npm start`
5. Before the first deploy, add these environment variables in Render's Environment settings:
   - `TELEGRAM_BOT_TOKEN` — the newly rotated token for the bot that owns this Mini App.
   - `MONGODB_URI` — the newly rotated MongoDB connection string.
   - `MONGODB_DB` — the exact database name used by the existing bot.
   - `NODE_ENV` — `production`
6. Save the environment settings, then deploy. The server intentionally exits at startup if required secrets are missing, and `/api/health` reports success only after MongoDB connects.
7. After deployment, open `https://YOUR-SERVICE.onrender.com/api/health`. Expected response includes `"ok":true` and `"database":"connected"`.
8. In `@BotFather`, configure the Mini App / Web App URL to the service's HTTPS root URL.

The Mini App backend reads the existing bot database, so MongoDB network access must allow the hosting service to connect. Keep database credentials private; never paste them into chat or commit them to GitHub. Do not enable marketplace purchases or game rewards until the remaining write workflows and transaction safeguards are implemented and tested.

The frontend is currently served by Express from this same service; Vercel is not required for the initial deployment. Free hosting tiers may sleep or have resource limits.
