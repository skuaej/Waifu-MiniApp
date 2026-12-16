require("dotenv").config();
const express = require("express");
const crypto = require("node:crypto");
const { MongoClient, ObjectId } = require("mongodb");
const path = require("node:path");

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || process.env.TOKEN || "";
const MONGODB_URI = process.env.MONGODB_URI || process.env.MONGO_URL || "";
const MONGODB_DB = process.env.MONGODB_DB || process.env.DB_NAME || "";
const client = new MongoClient(MONGODB_URI);
let db, dbReady = false;

const col = name => db.collection(name);
const now = () => new Date();
const plus24h = () => new Date(Date.now() + 86400000);
const safeId = value => { const n=Number(value); return Number.isSafeInteger(n)&&n>0?n:null; };
const safePrice = value => { const n=Number(value); return Number.isSafeInteger(n)&&n>0&&n<=1000000000?n:null; };
const cleanName = value => String(value||"Player").slice(0,80);
async function sendBotNotification(userId,message){
 if(!BOT_TOKEN||!Number.isSafeInteger(Number(userId)))return false;
 try{
  const response=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:Number(userId),text:message,disable_web_page_preview:true}),signal:AbortSignal.timeout(10000)});
  const result=await response.json();
  if(!response.ok||!result.ok){console.warn("Telegram notification failed:",result.description||response.status);return false;}
  return true;
 }catch(e){console.warn("Telegram notification failed:",e.message);return false;}
}
function verifyTelegramInitData(initData) {
  if (!BOT_TOKEN || !initData || typeof initData !== "string") return null;
  const params = new URLSearchParams(initData), hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
  const secret = crypto.createHmac("sha256","WebAppData").update(BOT_TOKEN).digest();
  const expected = crypto.createHmac("sha256",secret).update(check).digest("hex");
  const a=Buffer.from(expected,"hex"), b=Buffer.from(hash,"hex");
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null;
  const authDate=Number(params.get("auth_date")||0);
  if(!authDate||Date.now()/1000-authDate>86400||authDate>Date.now()/1000+60) return null;
  try { const user=JSON.parse(params.get("user")||"null"); return user&&Number.isInteger(user.id)?user:null; } catch{return null;}
}
function requireTelegram(req,res,next){
  const user=verifyTelegramInitData(req.get("X-Telegram-Init-Data")||"");
  if(!user)return res.status(401).json({error:"Open this app from the Telegram bot."});
  req.telegramUser=user;next();
}
function normalizeCharId(value){return String(value??"").trim().replace(/^0+(?=\d)/,"").toLowerCase();}
function ownedCharacter(player,charId){
  return (player?.characters||[]).find(c=>normalizeCharId(c?.id)===normalizeCharId(charId))||null;
}
function imageFrom(doc){
  const candidates=[doc?.img_url,doc?.image_url,doc?.imageUrl,doc?.image,doc?.img,doc?.photo_url,doc?.photo,doc?.avatar_url,doc?.avatar,doc?.thumbnail,doc?.cover,doc?.file_id,doc?.fileId,doc?.image_file_id,doc?.telegram_file_id,doc?.media,doc?.images,doc?.photos];
  const values=[];
  const collect=(value,depth=0)=>{
    if(value==null||depth>3)return;
    if(typeof value==="string"){values.push(value.trim());return;}
    if(Array.isArray(value)){for(const item of value)collect(item,depth+1);return;}
    if(typeof value==="object"){
      for(const key of ["url","src","file_id","fileId","img_url","image_url","image","photo_url"])if(value[key]!=null)collect(value[key],depth+1);
    }
  };
  for(const value of candidates)collect(value);
  const found=values.find(v=>v.startsWith("https://")||v.startsWith("http://"));
  if(found)return found;
  const fileId=values.find(v=>/^[A-Za-z0-9_=-]{20,}$/.test(v));
  return fileId?"/api/image/"+encodeURIComponent(fileId):"";
}
function imageFallbackFrom(doc){
 const keys=["file_id","fileId","image_file_id","telegram_file_id"];
 for(const key of keys){const value=doc?.[key];if(typeof value==="string"&&/^[A-Za-z0-9_=-]{20,}$/.test(value.trim()))return "/api/image/"+encodeURIComponent(value.trim());}
 for(const key of ["media","images","photos","img","image"]){
  const value=doc?.[key],items=Array.isArray(value)?value:[value];
  for(const item of items){if(item&&typeof item==="object")for(const field of keys){const id=item[field];if(typeof id==="string"&&/^[A-Za-z0-9_=-]{20,}$/.test(id.trim()))return "/api/image/"+encodeURIComponent(id.trim());}}
 }
 const raw=doc?.img_url||doc?.image_url||doc?.imageUrl||doc?.image||doc?.img;
 return typeof raw==="string"&&/^[A-Za-z0-9_=-]{20,}$/.test(raw.trim())?"/api/image/"+encodeURIComponent(raw.trim()):"";
}
function normalizeCatalogImage(doc){return {...doc,img_url:imageFrom(doc),img_fallback_url:imageFallbackFrom(doc)};}
function mergeOwnedWithCatalog(owned, catalog){
  const byId=new Map(catalog.map(c=>[normalizeCharId(c.id),normalizeCatalogImage(c)]));
  return (Array.isArray(owned)?owned:[]).map(entry=>{
    if(!entry||typeof entry!=="object")return entry;
    const base=byId.get(normalizeCharId(entry.id))||{};
    const entryImage=imageFrom(entry), catalogImage=imageFrom(base);
    const preferredImage=entry.img_url_format==="bot_api"
      ? (entryImage||catalogImage)
      : ((entryImage.startsWith("http://")||entryImage.startsWith("https://"))
          ? entryImage : (catalogImage||entryImage));
    return {...base,...entry,img_url:preferredImage,img_fallback_url:imageFallbackFrom(entry)||imageFallbackFrom(base),
      vid_url:entry.vid_url||base.vid_url||"",
      name:entry.name||base.name||"Character",
      anime:entry.anime||base.anime||"",
      rarity:entry.rarity||base.rarity||"",
      event:entry.event||base.event||entry.type||base.type||""
    };
  });
}
function validObjectId(value){return typeof value==="string"&&ObjectId.isValid(value);}

function istDayKey(date=new Date()){
 const shifted=new Date(date.getTime()+330*60000);
 return shifted.toISOString().slice(0,10);
}
function nextIstMidnight(day){
 const [y,m,d]=day.split("-").map(Number);
 return new Date(Date.UTC(y,m-1,d+1)-330*60000);
}
function dealPrice(character,globalGrabCount){
 const rarity=String(character.rarity||"").toLowerCase().replace(/[^a-z]/g,"");
 const event=String(character.event||character.type||"").toLowerCase().replace(/[^a-z]/g,"");
 const label=rarity+" "+event;
 const rand=(min,max)=>Math.floor(Math.random()*(max-min+1))+min;
 let base,adjustment=0;
 if(label.includes("shogunwaifu"))base=rand(8000,20000);
 else if(label.includes("shogunhus"))base=rand(10000,25000);
 else if(label.includes("supreme"))base=rand(5000,15000);
 else if(label.includes("cataphract"))base=rand(5000,15000);
 else {
  const bracket=globalGrabCount<=3?0:globalGrabCount<=15?1:globalGrabCount<=30?2:3;
  const prices={
   crossverss:[900,750,600,500],
   crossverse:[900,750,600,500],
   divine:[750,600,450,350],
   mythical:[600,500,400,300],
   mystical:[600,500,400,300],
   legendary:[300,250,200,150],
   rare:[90,90,90,90],
   uncommon:[60,60,60,60],
   medium:[50,50,50,50],
   common:[30,30,30,30]
  };
  const key=Object.keys(prices).find(k=>label.includes(k));
  if(!key)return null;
  base=prices[key][bracket];
  const ranges={crossverss:[-150,200],crossverse:[-150,200],divine:[-70,150],mythical:[-50,100],mystical:[-50,100],legendary:[-40,80]};
  const range=ranges[key];
  if(range)adjustment=rand(range[0],range[1]);
 }
 return {basePrice:base,adjustment,price:Math.max(1,base+adjustment)};
}
async function globalGrabCounts(characters){
 const ids=characters.map(c=>String(c.id));
 if(!ids.length)return new Map();
 const rows=await col("user_collection_lmaoooo").aggregate([
  {$unwind:"$characters"},
  {$match:{"characters.id":{$in:ids}}},
  {$group:{_id:{$toString:"$characters.id"},count:{$sum:1}}}
 ]).toArray();
 return new Map(rows.map(x=>[String(x._id),Number(x.count)||0]));
}

function mergeDealWithCatalog(deal,catalogById){
  const base=normalizeCatalogImage(catalogById.get(normalizeCharId(deal?.id))||{});
  const dealImage=imageFrom(deal), catalogImage=imageFrom(base);
  const preferredImage=deal?.img_url_format==="bot_api"
    ? (dealImage||catalogImage)
    : ((dealImage.startsWith("http://")||dealImage.startsWith("https://"))
        ? dealImage : (catalogImage||dealImage));
  return {...base,...deal,img_url:preferredImage,
    img_fallback_url:imageFallbackFrom(deal)||imageFallbackFrom(base)};
}
function publicListing(item,userId,catalogById){
  const created=item.created_at||item.createdAt;
  const expired=Number(item.seller_id)!==Number(userId)&&created&&Date.now()-new Date(created).getTime()>=86400000;
  const saved=item.character||{}, base=catalogById.get(normalizeCharId(item.char_id))||{};
  const savedImage=imageFrom(saved), catalogImage=imageFrom(base);
  const preferredImage=saved.img_url_format==="bot_api"
    ? (savedImage||catalogImage)
    : ((savedImage.startsWith("http://")||savedImage.startsWith("https://"))
        ? savedImage : (catalogImage||savedImage));
  const character={...base,...saved,img_url:preferredImage,img_fallback_url:imageFallbackFrom(saved)||imageFallbackFrom(base)};
  return {...item,character,expired:!!expired,name:character.name||"Character",img_url:preferredImage,anime:character.anime||"",rarity:character.rarity||"",event:character.event||character.type||"",type:character.type||character.event||""};
}
// Serve Telegram photo file_ids stored by the original Pyrogram bot.
app.get("/api/image/:fileId",async(req,res)=>{
 try{
  const fileId=String(req.params.fileId||"");
  if(!/^[A-Za-z0-9_=-]{20,}$/.test(fileId))return res.status(400).end();
  if(!BOT_TOKEN)return res.status(503).json({error:"Image service is not configured."});
  const metaResponse=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/getFile?file_id="+encodeURIComponent(fileId),{signal:AbortSignal.timeout(15000)});
  if(!metaResponse.ok)return res.status(502).end();
  const meta=await metaResponse.json();
  if(!meta.ok||!meta.result?.file_path)return res.status(404).end();
  const fileResponse=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+meta.result.file_path,{signal:AbortSignal.timeout(30000)});
  if(!fileResponse.ok)return res.status(502).end();
  const reportedType=fileResponse.headers.get("content-type")||"";
  const ext=path.extname(meta.result.file_path).toLowerCase();
  const guessedType=({".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".webp":"image/webp",".gif":"image/gif",".bmp":"image/bmp"})[ext]||"";
  const contentType=reportedType.startsWith("image/")?reportedType:(guessedType||reportedType||"application/octet-stream");
  if(!contentType.startsWith("image/"))return res.status(415).end();
  const bytes=Buffer.from(await fileResponse.arrayBuffer());
  if(bytes.length>20*1024*1024)return res.status(413).end();
  res.set("Content-Type",contentType);
  res.set("Cache-Control","public, max-age=604800, stale-while-revalidate=2592000");
  res.set("X-Content-Type-Options","nosniff");
  res.send(bytes);
 }catch(e){console.error("telegram image proxy",e.message);res.status(502).end();}
});
app.get("/api/health",(_req,res)=>res.status(dbReady?200:503).json({ok:dbReady,service:"waifu-miniapp",database:dbReady?"connected":"not_connected"}));

app.get("/api/bootstrap",requireTelegram,async(req,res)=>{
 try{
  const userId=req.telegramUser.id;
  const [characters,player,rawListings]=await Promise.all([
   col("anime_characters_lol").find({}).limit(5000).toArray(),
   col("user_collection_lmaoooo").findOne({$or:[{id:userId},{id:String(userId)}]}),
   col("p2p_listings").find({status:"active"}).sort({updated_at:-1,created_at:-1}).limit(300).toArray()
  ]);
  const catalogById=new Map(characters.map(c=>[normalizeCharId(c.id),c]));
  if(player){player.characters=mergeOwnedWithCatalog(player.characters,characters);}
  res.json({user:{id:userId,firstName:req.telegramUser.first_name||"Player"},characters:characters.map(normalizeCatalogImage),player,listings:rawListings.map(x=>publicListing(x,userId,catalogById))});
 }catch(e){console.error("bootstrap",e);res.status(500).json({error:"Could not load game data."});}
});
app.get("/api/listings/:id",requireTelegram,async(req,res)=>{
 try{
  const item=await col("p2p_listings").findOne({listing_id:req.params.id});
  if(!item)return res.status(404).json({error:"Marketplace listing was not found."});
  const charId=item.char_id??item.character?.id;
  const keys=[...new Set([charId,item.character?.id].filter(v=>v!=null).flatMap(v=>[String(v),...(Number.isFinite(Number(v))?[Number(v)]:[])]))];
  const catalogue=keys.length?await col("anime_characters_lol").find({id:{$in:keys}}).toArray():[];
  const catalogById=new Map(catalogue.map(c=>[normalizeCharId(c.id),c]));
  res.json(publicListing(item,req.telegramUser.id,catalogById));
 }catch(e){console.error("shared listing",e);res.status(500).json({error:"Could not load this marketplace listing."});}
});

// Player-specific Daily Deals are generated only when that player opens this page.
app.get("/api/deals",requireTelegram,async(req,res)=>{
 const userId=req.telegramUser.id,day=istDayKey(),expiresAt=nextIstMidnight(day);
 const dealsCol=col("waifu_player_daily_deals"),key={userId,day};
 try{
  let daily=await dealsCol.findOne(key);
  if(!daily){
   const catalogue=await col("anime_characters_lol").find({}).limit(10000).toArray();
   const eligible=catalogue.filter(c=>c&&c.id!=null&&dealPrice(c,0));
   if(!eligible.length)return res.json({day,characters:[],claims:0,remainingClaims:2,expiresAt});
   for(let i=eligible.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[eligible[i],eligible[j]]=[eligible[j],eligible[i]];}
   const chosen=eligible.slice(0,10);
   const counts=await globalGrabCounts(chosen);
   const characters=chosen.map(character=>{
    const globalGrabCount=counts.get(String(character.id))||0;
    const pricing=dealPrice(character,globalGrabCount);
    return {...character,globalGrabCount,...pricing};
   });
   const doc={...key,characters,claims:0,claimedCharacterIds:[],createdAt:now(),expiresAt};
   try{await dealsCol.insertOne(doc);daily=doc;}
   catch(e){if(e.code!==11000)throw e;daily=await dealsCol.findOne(key);}
  }
  if(!daily)return res.status(500).json({error:"Could not create today's deals."});
  const catalogue=await col("anime_characters_lol").find({}).limit(10000).toArray();
  const catalogById=new Map(catalogue.map(c=>[normalizeCharId(c.id),c]));
  const claimed=new Set((daily.claimedCharacterIds||[]).map(String));
  res.json({...daily,characters:(daily.characters||[]).filter(deal=>!claimed.has(String(deal.id))).map(deal=>mergeDealWithCatalog(deal,catalogById)),remainingClaims:Math.max(0,2-Number(daily.claims||0))});
 }catch(e){console.error("daily deals",e);res.status(500).json({error:"Could not load daily deals."});}
});
app.post("/api/deals/:characterId/claim",requireTelegram,async(req,res)=>{
 const userId=req.telegramUser.id,day=istDayKey(),session=client.startSession();
 try{
  let receipt=null;
  await session.withTransaction(async()=>{
   const dealsCol=col("waifu_player_daily_deals"),daily=await dealsCol.findOne({userId,day,expiresAt:{$gt:now()}},{session});
   if(!daily)throw Object.assign(new Error("Today's Daily Deals have not been loaded."),{status:404});
   if(Number(daily.claims||0)>=2)throw Object.assign(new Error("You have used both Daily Deal claims for today."),{status:429});
   const characterDeal=(daily.characters||[]).find(x=>String(x.id)===String(req.params.characterId));
   if(!characterDeal)throw Object.assign(new Error("This character is not in your Daily Deals."),{status:404});
   if((daily.claimedCharacterIds||[]).includes(String(req.params.characterId)))throw Object.assign(new Error("You have already claimed this character today."),{status:409});
   const price=safePrice(characterDeal.price),player=await col("user_collection_lmaoooo").findOne({id:userId},{session});
   if(!player)throw Object.assign(new Error("Player account not found."),{status:404});
   if(!price)throw Object.assign(new Error("This deal has an invalid price."),{status:409});if(Number(player.balance||0)<price)throw Object.assign(new Error("Not enough Slice Coins. This deal costs "+price+" Slice Coins; you have "+Number(player.balance||0)+". You need "+(price-Number(player.balance||0))+" more."),{status:409});
   const counted=await dealsCol.updateOne({userId,day,claims:{$lt:2},claimedCharacterIds:{$ne:String(req.params.characterId)}},{$inc:{claims:1},$addToSet:{claimedCharacterIds:String(req.params.characterId)}},{session});
   if(!counted.modifiedCount)throw Object.assign(new Error("Daily claim limit reached or character already claimed."),{status:429});
   const {globalGrabCount,basePrice,adjustment,price:dailyPrice,...ownedCharacter}=characterDeal;
   const debit=await col("user_collection_lmaoooo").updateOne({id:userId,balance:{$gte:price}},{$inc:{balance:-price},$push:{characters:ownedCharacter}},{session});
   if(!debit.modifiedCount)throw Object.assign(new Error("Your balance changed; claim was not completed."),{status:409});
   receipt={character:characterDeal,price,balance:Number(player.balance||0)-price,claims:Number(daily.claims||0)+1,remainingClaims:Math.max(0,1-Number(daily.claims||0))};
  });
  res.json({ok:true,...receipt});
 }catch(e){console.error("daily deal claim",e.message);res.status(e.status||500).json({error:e.status?e.message:"Could not complete this claim safely."});}
 finally{await session.endSession();}
});

app.get("/api/transactions",requireTelegram,async(req,res)=>{
 try{
  const rows=await col("p2p_listings").find({$or:[{seller_id:req.telegramUser.id,status:"sold"},{buyer_id:req.telegramUser.id,status:"sold"}]}).sort({sold_at:-1}).limit(500).toArray();
  const ids=[...new Set(rows.flatMap(x=>[Number(x.seller_id),Number(x.buyer_id)]).filter(Number.isSafeInteger))];
  const players=ids.length?await col("user_collection_lmaoooo").find({id:{$in:ids}}).toArray():[];
  const names=new Map(players.map(p=>[Number(p.id),cleanName(p.first_name||p.name||p.username||p.firstName||"Player")]));
  res.json(rows.map(x=>({...x,
   seller_name:x.seller_name||names.get(Number(x.seller_id))||"Unknown player",
   buyer_name:x.buyer_name||names.get(Number(x.buyer_id))||"Unknown player"
  })));
 }catch(e){console.error("transactions",e);res.status(500).json({error:"Could not load transaction history."});}
});
// Direct marketplace offers; pending offers expire after 24 hours.
app.get("/api/offers",requireTelegram,async(req,res)=>{
 try{
  const userId=req.telegramUser.id;
  await col("p2p_offers").updateMany({status:"pending",expires_at:{$lte:now()}},{$set:{status:"expired",updated_at:now()}});
  const rows=await col("p2p_offers").find({$or:[{buyer_id:userId},{seller_id:userId}]}).sort({updated_at:-1,created_at:-1}).limit(300).toArray();
  const ids=[...new Set(rows.flatMap(x=>[Number(x.buyer_id),Number(x.seller_id)]).filter(Number.isSafeInteger))];
  const players=ids.length?await col("user_collection_lmaoooo").find({id:{$in:ids}}).toArray():[];
  const names=new Map(players.map(p=>[Number(p.id),cleanName(p.first_name||p.name||p.username||p.firstName||"Player")]));
  res.json(rows.map(x=>({...x,buyer_name:x.buyer_name||names.get(Number(x.buyer_id))||"Unknown player",seller_name:x.seller_name||names.get(Number(x.seller_id))||"Unknown player"})));
 }catch(e){console.error("offers",e);res.status(500).json({error:"Could not load offers."});}
});
app.post("/api/listings/:id/offers",requireTelegram,async(req,res)=>{
 const buyerId=req.telegramUser.id,amount=safePrice(req.body.amount);
 if(!amount)return res.status(400).json({error:"Enter a valid positive offer."});
 try{
  const listing=await col("p2p_listings").findOne({listing_id:req.params.id,status:"active"});
  if(!listing)return res.status(404).json({error:"Listing is no longer available."});
  if(Number(listing.seller_id)===buyerId)return res.status(400).json({error:"You cannot offer on your own listing."});
  const existing=await col("p2p_offers").findOne({listing_id:listing.listing_id,buyer_id:buyerId,status:"pending",expires_at:{$gt:now()}});
  if(existing)return res.status(409).json({error:"You already have a pending offer for this listing. Withdraw it before sending another."});
  const offer={listing_id:listing.listing_id,char_id:listing.char_id,character:listing.character,listing_price:listing.price,amount,buyer_id:buyerId,buyer_name:cleanName(req.telegramUser.first_name||req.telegramUser.username),seller_id:Number(listing.seller_id),seller_name:cleanName(listing.seller_name),status:"pending",created_at:now(),expires_at:plus24h()};
  const result=await col("p2p_offers").insertOne(offer);
  await sendBotNotification(offer.seller_id,"Grab Your Waifu:\nYou received an offer of ₲ "+amount+". Open the market to review it within 24 hours.\nhttps://t.me/slice_character_bot");
  res.status(201).json({ok:true,id:String(result.insertedId)});
 }catch(e){console.error("create offer",e);res.status(500).json({error:"Could not send offer."});}
});
app.patch("/api/offers/:id",requireTelegram,async(req,res)=>{
 if(!validObjectId(req.params.id))return res.status(400).json({error:"Invalid offer ID."});
 const amount=safePrice(req.body.amount);if(!amount)return res.status(400).json({error:"Enter a valid positive offer amount."});
 try{const offer=await col("p2p_offers").findOneAndUpdate({_id:new ObjectId(req.params.id),buyer_id:req.telegramUser.id,status:"pending",expires_at:{$gt:now()}},{$set:{amount,updated_at:now()}},{returnDocument:"after"});
 if(!offer)return res.status(404).json({error:"Pending offer not found, expired, or no longer yours."});
 await sendBotNotification(offer.seller_id,"Grab Your Waifu:\nThe offer was updated to ₲ "+amount+". Open the market to review it within 24 hours.\nhttps://t.me/slice_character_bot");
 res.json({ok:true,amount});
 }catch(e){console.error("edit offer",e);res.status(500).json({error:"Could not update offer amount."});}
});
app.post("/api/offers/:id/withdraw",requireTelegram,async(req,res)=>{
 if(!validObjectId(req.params.id))return res.status(400).json({error:"Invalid offer ID."});
 try{const r=await col("p2p_offers").updateOne({_id:new ObjectId(req.params.id),buyer_id:req.telegramUser.id,status:"pending",expires_at:{$gt:now()}},{$set:{status:"withdrawn",updated_at:now()}});
 if(!r.modifiedCount)return res.status(404).json({error:"Pending offer not found or no longer yours."});res.json({ok:true});
 }catch(e){console.error("withdraw offer",e);res.status(500).json({error:"Could not withdraw offer."});}
});
app.post("/api/offers/:id/decline",requireTelegram,async(req,res)=>{
 if(!validObjectId(req.params.id))return res.status(400).json({error:"Invalid offer ID."});
 try{const r=await col("p2p_offers").updateOne({_id:new ObjectId(req.params.id),seller_id:req.telegramUser.id,status:"pending",expires_at:{$gt:now()}},{$set:{status:"declined",updated_at:now()}});
 if(!r.modifiedCount)return res.status(404).json({error:"Pending offer not found or no longer yours."});res.json({ok:true});
 }catch(e){console.error("decline offer",e);res.status(500).json({error:"Could not decline offer."});}
});
app.post("/api/offers/:id/accept",requireTelegram,async(req,res)=>{
 if(!validObjectId(req.params.id))return res.status(400).json({error:"Invalid offer ID."});
 const sellerId=req.telegramUser.id,session=client.startSession();
 try{
  let receipt=null;
  await session.withTransaction(async()=>{
   const offer=await col("p2p_offers").findOne({_id:new ObjectId(req.params.id),seller_id:sellerId,status:"pending",expires_at:{$gt:now()}},{session});
   if(!offer)throw Object.assign(new Error("Pending offer not found or expired."),{status:404});
   const listing=await col("p2p_listings").findOne({listing_id:offer.listing_id,status:"active",seller_id:sellerId},{session});
   if(!listing)throw Object.assign(new Error("This listing is no longer available."),{status:409});
   const buyerId=Number(offer.buyer_id),price=safePrice(offer.amount);
   const seller=await col("user_collection_lmaoooo").findOne({id:sellerId},{session});
   const buyer=await col("user_collection_lmaoooo").findOne({id:buyerId},{session});
   if(!seller||!buyer||!ownedCharacter(seller,offer.char_id))throw Object.assign(new Error("Buyer or seller collection is unavailable."),{status:409});
   if(!price||Number(buyer.balance||0)<price)throw Object.assign(new Error("Buyer does not have enough Slice Coins to complete this offer."),{status:409});
   const claimed=await col("p2p_offers").updateOne({_id:offer._id,status:"pending",expires_at:{$gt:now()}},{$set:{status:"accepted",accepted_at:now()}},{session});
   if(!claimed.modifiedCount)throw Object.assign(new Error("This offer has already been handled."),{status:409});
   const pull=await col("user_collection_lmaoooo").updateOne({id:sellerId,"characters.id":offer.char_id},{$unset:{"characters.$":""},$inc:{balance:price}},{session});
   if(!pull.modifiedCount)throw Object.assign(new Error("Seller no longer owns this character."),{status:409});
   await col("user_collection_lmaoooo").updateOne({id:sellerId},{$pull:{characters:null}},{session});
   const debit=await col("user_collection_lmaoooo").updateOne({id:buyerId,balance:{$gte:price}},{$push:{characters:listing.character},$inc:{balance:-price}},{session});
   if(!debit.modifiedCount)throw Object.assign(new Error("Buyer balance changed; offer was not completed."),{status:409});
   await col("p2p_listings").updateOne({_id:listing._id,status:"active"},{$set:{status:"sold",buyer_id:buyerId,buyer_name:offer.buyer_name,sold_at:now(),sold_price:price}},{session});
   await col("p2p_offers").updateMany({listing_id:offer.listing_id,_id:{$ne:offer._id},status:"pending"},{$set:{status:"declined",updated_at:now()}},{session});
   receipt={character:listing.character,price,buyerId,buyerName:offer.buyer_name,sellerId};
  });
  await sendBotNotification(receipt.buyerId,"Grab Your Waifu:\nYour offer of ₲ "+receipt.price+" was accepted. The character is now in your collection.\nhttps://t.me/slice_character_bot");
  res.json({ok:true,receipt});
 }catch(e){console.error("accept offer",e.message);res.status(e.status||500).json({error:e.status?e.message:"Could not complete offer safely."});}
 finally{await session.endSession();}
});

app.get("/api/filters",requireTelegram,async(_req,res)=>{
 try{
  const [config,catalogue,listings]=await Promise.all([
   col("waifu_app_config").findOne({_id:"filters"}),
   col("anime_characters_lol").find({}, {projection:{rarity:1,event:1,type:1,events:1}}).limit(10000).toArray(),
   col("p2p_listings").find({status:"active"},{projection:{character:1}}).limit(1000).toArray()
  ]);
  const defaults={types:["Chibi","Royalty","Chinese","Assembly","Kimono","Maid","School","Bunny","Egypt","Wedding","Nun","Pirate","Nurses","Angelic","Police","Shinobi","Kitty","Athletic","Gothic","Yakuza","First Nation","Halloween","Christmas","Knight","Shogun","Exotic"],rarities:["Common","Uncommon","Medium","Rare","Legendary","Mystical","Divine","CrossVerse","Cataphract","Supreme"]};
  const labels=value=>value==null?[]:Array.isArray(value)?value.flatMap(labels):typeof value==="string"||typeof value==="number"?[String(value).trim()].filter(Boolean):[];
  const unique=values=>{const seen=new Set();return values.filter(v=>{const key=String(v).normalize("NFKD").replace(/[^a-z0-9]/gi,"").toLowerCase();if(!key||seen.has(key))return false;seen.add(key);return true;}).sort((a,b)=>a.localeCompare(b));};
  const docs=[...catalogue,...listings.map(x=>x.character||{})];
  const types=unique([...(config?.types||defaults.types),...docs.flatMap(x=>[...labels(x.event),...labels(x.type),...labels(x.events)])]);
  const rarities=unique([...(config?.rarities||defaults.rarities),...docs.flatMap(x=>labels(x.rarity))]);
  res.json({types,rarities});
 }catch(e){console.error("filters",e);res.status(500).json({error:"Could not load filters."});}
});

// Create a marketplace listing from a character the authenticated player owns.
app.post("/api/listings",requireTelegram,async(req,res)=>{
 const charId=String(req.body.characterId||"").slice(0,80),price=safePrice(req.body.price),userId=req.telegramUser.id;
 if(!charId||!price)return res.status(400).json({error:"Choose a character and enter a valid positive price."});
 try{
  const player=await col("user_collection_lmaoooo").findOne({id:userId});
  const character=ownedCharacter(player,charId);
  if(!character)return res.status(404).json({error:"You do not own that character."});
  const day=istDayKey(),dayStart=new Date(nextIstMidnight(day).getTime()-86400000);
  const dailyListingCount=await col("p2p_listings").countDocuments({seller_id:userId,created_at:{$gte:dayStart}});
  if(dailyListingCount>=20)return res.status(429).json({error:"Daily listing limit reached. You can create up to 20 listings per day. Try again after midnight IST."});
  const sellerActiveListings=await col("p2p_listings").find({seller_id:userId,status:"active"}).toArray();
  const existingListing=sellerActiveListings.find(x=>normalizeCharId(x.char_id??x.character?.id)===normalizeCharId(charId));
  if(existingListing)return res.status(409).json({error:"This character is already listed. The same character cannot be listed again. If you want to list it again, edit the price on your existing listing."});
  const created_at=now(),listing={listing_id:crypto.randomUUID(),seller_id:userId,seller_name:cleanName(req.telegramUser.first_name),char_id:charId,character,price,status:"active",created_at};
  await col("p2p_listings").insertOne(listing);res.status(201).json({ok:true,listing});
 }catch(e){console.error("create listing",e);res.status(500).json({error:"Could not publish listing."});}
});
app.patch("/api/listings/:id",requireTelegram,async(req,res)=>{
 const price=safePrice(req.body.price);if(!price)return res.status(400).json({error:"Enter a valid positive price."});
 try{
  const result=await col("p2p_listings").updateOne({listing_id:req.params.id,seller_id:req.telegramUser.id,status:"active"},{$set:{price,updated_at:now()}});
  if(!result.modifiedCount)return res.status(404).json({error:"Active listing not found or not yours."});
  res.json({ok:true});
 }catch(e){console.error("edit listing",e);res.status(500).json({error:"Could not update price."});}
});
app.delete("/api/listings/:id",requireTelegram,async(req,res)=>{
 try{
  const result=await col("p2p_listings").updateOne({listing_id:req.params.id,seller_id:req.telegramUser.id,status:"active"},{$set:{status:"cancelled",cancelled_at:now()}});
  if(!result.modifiedCount)return res.status(404).json({error:"Active listing not found or not yours."});
  res.json({ok:true});
 }catch(e){console.error("remove listing",e);res.status(500).json({error:"Could not remove listing."});}
});
// All balance and character changes occur in one Mongo transaction.
app.post("/api/listings/:id/buy",requireTelegram,async(req,res)=>{
 const buyerId=req.telegramUser.id,session=client.startSession();
 try{
  let receipt=null;
  await session.withTransaction(async()=>{
   const listing=await col("p2p_listings").findOne({listing_id:req.params.id,status:"active"},{session});
   if(!listing)throw Object.assign(new Error("Listing is no longer available."),{status:404});
   if(Number(listing.seller_id)===buyerId)throw Object.assign(new Error("You cannot buy your own listing."),{status:400});
   const created=listing.created_at||listing.createdAt;
   if(created&&Date.now()-new Date(created).getTime()>=86400000)throw Object.assign(new Error("This listing has expired."),{status:410});
   const sellerId=Number(listing.seller_id),price=safePrice(listing.price);
   if(!sellerId||!price||!listing.character)throw Object.assign(new Error("Listing data is invalid."),{status:409});
   const seller=await col("user_collection_lmaoooo").findOne({id:sellerId},{session});
   const buyer=await col("user_collection_lmaoooo").findOne({id:buyerId},{session});
   if(!seller||!buyer)throw Object.assign(new Error("Buyer or seller account was not found."),{status:404});
   if(!ownedCharacter(seller,listing.char_id))throw Object.assign(new Error("Seller no longer owns this character."),{status:409});
   if(Number(buyer.balance||0)<price)throw Object.assign(new Error("Not enough Slice Coins. This character costs "+price+" Slice Coins; you have "+Number(buyer.balance||0)+". You need "+(price-Number(buyer.balance||0))+" more."),{status:400});
   const claim=await col("p2p_listings").updateOne({_id:listing._id,status:"active"},{$set:{status:"processing"}},{session});
   if(!claim.modifiedCount)throw Object.assign(new Error("Someone else is buying this listing."),{status:409});
   const pull=await col("user_collection_lmaoooo").updateOne({id:sellerId,"characters.id":listing.char_id},{$unset:{"characters.$":""},$inc:{balance:price}},{session});
   if(!pull.modifiedCount)throw Object.assign(new Error("Seller no longer owns this character."),{status:409});
   await col("user_collection_lmaoooo").updateOne({id:sellerId},{$pull:{characters:null}},{session});
   const debit=await col("user_collection_lmaoooo").updateOne({id:buyerId,balance:{$gte:price}},{$push:{characters:listing.character},$inc:{balance:-price}},{session});
   if(!debit.modifiedCount)throw Object.assign(new Error("Insufficient balance or account changed. Try again."),{status:409});
   await col("p2p_listings").updateOne({_id:listing._id,status:"processing"},{$set:{status:"sold",buyer_id:buyerId,buyer_name:cleanName(req.telegramUser.first_name||req.telegramUser.username||"Player"),sold_at:now()}},{session});
   // Only this listing is marked sold. Other independently priced listings remain active.
   receipt={character:listing.character,price,sellerId};
  });
  res.json({ok:true,receipt});
 }catch(e){console.error("buy listing",e.message);res.status(e.status||500).json({error:e.status?e.message:"Purchase failed safely. Please retry."});}
 finally{await session.endSession();}
});

// Daily deals: a player can offer a character they own; entries expire after 24 hours.
// Server-enforced shared daily reward cap; game clients cannot choose arbitrary rewards.
app.get("/api/games/status",requireTelegram,async(req,res)=>{
 try{const row=await col("waifu_game_rewards").findOne({userId:req.telegramUser.id,day:istDayKey()});res.json({earned:Math.min(100,Number(row?.earned||0)),dailyLimit:100})}
 catch(e){console.error("game status",e);res.status(500).json({error:"Could not load game rewards."})}
});
app.post("/api/games/reward",requireTelegram,async(req,res)=>{
 const game=String(req.body.game||"");
 if(game!=="flappy-bird")return res.status(400).json({error:"Unknown game."});
 try{
  const userId=req.telegramUser.id,day=istDayKey();
  const score=Math.max(0,Math.min(10000,Math.floor(Number(req.body.score)||0)));
  // Score is converted on the server: 1 point = 5 Slice Coins, max 10 per run.
  const reward=Math.min(10,score*5);
  if(!reward)return res.status(400).json({error:"Score at least 1 point to earn Slice Coins."});
  const rewards=col("waifu_game_rewards"),key={userId,day};
  let allowed=0,earned=0;
  // Optimistic update prevents concurrent plays from exceeding the daily cap.
  for(let attempt=0;attempt<8;attempt++){
   const existing=await rewards.findOne(key),previous=Number(existing?.earned||0);
   allowed=Math.min(reward,Math.max(0,100-previous));
   if(!allowed){earned=previous;break;}
   if(existing){
    const changed=await rewards.updateOne({...key,earned:previous},{$inc:{earned:allowed},$set:{updatedAt:now()}});
    if(!changed.modifiedCount)continue;
    earned=previous+allowed;break;
   }else{
    try{await rewards.insertOne({...key,earned:allowed,createdAt:now(),updatedAt:now()});earned=allowed;break;}
    catch(err){if(err.code===11000)continue;throw err;}
   }
  }
  if(allowed&&earned===0)return res.status(409).json({error:"Please submit your score again."});
  if(!allowed)return res.status(429).json({error:"Daily 100 Slice Coins reward limit reached.",dailyTotal:earned,dailyLimit:100});
  const player=await col("user_collection_lmaoooo").findOne({id:userId});
  if(!player){await rewards.updateOne(key,{$inc:{earned:-allowed}});return res.status(404).json({error:"Player account not found."});}
  await col("user_collection_lmaoooo").updateOne({id:userId},{$inc:{balance:allowed}});
  res.json({ok:true,score,earned:allowed,dailyTotal:earned,dailyLimit:100});
 }catch(e){console.error("game reward",e);res.status(500).json({error:"Could not grant game reward."});}
});

app.get("*",(_req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
async function start(){
 if(!BOT_TOKEN)throw new Error("Missing TELEGRAM_BOT_TOKEN environment variable.");
 if(!MONGODB_URI)throw new Error("Missing MONGODB_URI (or MONGO_URL) environment variable.");
 if(!MONGODB_DB)throw new Error("Missing MONGODB_DB (or DB_NAME) environment variable.");
 await client.connect();db=client.db(MONGODB_DB);await db.command({ping:1});await col("waifu_player_daily_deals").createIndex({userId:1,day:1},{unique:true});await col("waifu_game_rewards").createIndex({userId:1,day:1},{unique:true});dbReady=true;console.log("Connected to MongoDB");
 app.listen(PORT,()=>console.log("Waifu Mini App API listening on "+PORT));
}
start().catch(async e=>{console.error("Startup failed:",e.message);try{await client.close()}catch{}process.exit(1)});
