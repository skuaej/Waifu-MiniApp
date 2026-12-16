require("dotenv").config();
const express = require("express");
const crypto = require("node:crypto");
const { MongoClient } = require("mongodb");
const path = require("node:path");

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const client = new MongoClient(process.env.MONGODB_URI || "");
let db;
let dbReady = false;

function verifyTelegramInitData(initData) {
  if (!BOT_TOKEN || !initData || typeof initData !== "string") return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const expected = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    return user && Number.isInteger(user.id) ? user : null;
  } catch { return null; }
}

function requireTelegram(req, res, next) {
  const initData = req.get("X-Telegram-Init-Data") || "";
  const user = verifyTelegramInitData(initData);
  if (!user) return res.status(401).json({ error: "Open this app from the Telegram bot." });
  req.telegramUser = user;
  next();
}

function safeId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

app.get("/api/health", (_req, res) => {
  const ok = dbReady;
  res.status(ok ? 200 : 503).json({ ok, service: "waifu-miniapp", database: ok ? "connected" : "not_connected" });
});

app.get("/api/bootstrap", requireTelegram, async (req, res) => {
  try {
    const userId = req.telegramUser.id;
    const [characters, player] = await Promise.all([
      db.collection("anime_characters_lol").find({}).limit(300).toArray(),
      db.collection("user_collection_lmaoooo").findOne({ id: userId })
    ]);
    const rawListings = await db.collection("p2p_listings").find({ status: "active" }).sort({ created_at: -1 }).limit(200).toArray();
    const now = Date.now();
    const listings = rawListings
      .map(item => ({
        ...item,
        name: item.character?.name || "Character",
        img_url: item.character?.img_url || "",
        anime: item.character?.anime || "",
        rarity: item.character?.rarity || "",
        expired: item.seller_id !== userId && item.created_at
          ? now - new Date(item.created_at).getTime() >= 86400000
          : false
      }));
    res.json({
      user: { id: userId, firstName: req.telegramUser.first_name || "Player" },
      characters,
      player,
      listings
    });
  } catch (error) {
    console.error("bootstrap:", error.message);
    res.status(500).json({ error: "Could not load game data. Check database collection names and access." });
  }
});

app.get("/api/deals", requireTelegram, async (_req, res) => {
  try {
    const now = new Date();
    const rows = await db.collection("waifu_daily_deals")
      .find({ expiresAt: { $gt: now } })
      .sort({ offer: -1, createdAt: 1 }).limit(10).toArray();
    res.json(rows);
  } catch (error) { res.status(500).json({ error: "Could not load daily deals." }); }
});

app.get("/api/requests", requireTelegram, async (_req, res) => {
  try {
    const rows = await db.collection("waifu_daily_requests")
      .find({ expiresAt: { $gt: new Date() }, status: { $ne: "closed" } })
      .sort({ createdAt: -1 }).limit(100).toArray();
    res.json(rows);
  } catch (error) { res.status(500).json({ error: "Could not load requests." }); }
});

app.post("/api/requests/:id/close", requireTelegram, async (req, res) => {
  try {
    const { ObjectId } = require("mongodb");
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid request ID." });
    const result = await db.collection("waifu_daily_requests").updateOne(
      { _id: new ObjectId(req.params.id), requesterId: req.telegramUser.id, expiresAt: { $gt: new Date() } },
      { $set: { status: "closed", closedAt: new Date() } }
    );
    if (!result.modifiedCount) return res.status(404).json({ error: "Request not found or not yours." });
    res.json({ ok: true });
  } catch (error) { res.status(500).json({ error: "Could not close request." }); }
});

app.get("/api/filters", requireTelegram, async (_req, res) => {
  try {
    const config = await db.collection("waifu_app_config").findOne({ _id: "filters" });
    res.json(config?.types ? config : {
      types: ["Chibi","Royalty","Chinese","Assembly","Kimono","Maid","School","Bunny","Egypt","Wedding","Nun","Pirate","Nurses","Angelic","Police","Shinobi","Kitty","Athletic","Gothic","Yakuza","First Nation","Halloween","Christmas","Knight","Shogun","Exotic"],
      rarities: ["Common","Uncommon","Medium","Rare","Legendary","Mystical","Divine","CrossVerse","Cataphract","Supreme"]
    });
  } catch { res.status(500).json({ error: "Could not load filters." }); }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

async function start() {
  if (!BOT_TOKEN) throw new Error("Missing TELEGRAM_BOT_TOKEN environment variable.");
  if (!process.env.MONGODB_URI) throw new Error("Missing MONGODB_URI environment variable.");
  if (!process.env.MONGODB_DB) throw new Error("Missing MONGODB_DB environment variable.");

  await client.connect();
  db = client.db(process.env.MONGODB_DB);
  await db.command({ ping: 1 });
  dbReady = true;
  console.log("Connected to MongoDB");

  app.listen(PORT, () => console.log("Waifu Mini App API listening on " + PORT));
}
start().catch(async error => {
  console.error("Startup failed:", error.message);
  try { await client.close(); } catch {}
  process.exit(1);
});