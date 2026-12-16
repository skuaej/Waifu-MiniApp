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

## Deploy
- Backend: Render or Koyeb (Node web service)
- Frontend: currently served by Express from the same service; alternatively split `public/` to Vercel and configure an API base URL/CORS.
- Set the Telegram bot's Web App URL to the deployed HTTPS URL using BotFather.
- Free hosting tiers may sleep or have resource limits. Use a persistent database and configure health checks.
