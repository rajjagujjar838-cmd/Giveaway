const TelegramBot = require("node-telegram-bot-api");
const {
  getState,
  setAwaitingParticipants,
  setLastResults,
  setGiveawayTitle,
  setRegistrationOpen,
  setWinnerSlot,
  removeWinnerSlot,
  clearWinners,
  clearRegistrants,
  removeRegistrant,
  addRegistrant,
  addChannel,
  removeChannel,
  registrationSessions,
  adminSessions,
} = require("./state");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID
  ? parseInt(process.env.ADMIN_TELEGRAM_ID, 10)
  : null;

if (!TOKEN) { console.error("ERROR: TELEGRAM_BOT_TOKEN not set"); process.exit(1); }
if (!ADMIN_ID) { console.error("ERROR: ADMIN_TELEGRAM_ID not set"); process.exit(1); }

process.on("unhandledRejection", (reason) => {
  console.warn("Suppressed rejection:", String(reason).slice(0, 150));
});

const bot = new TelegramBot(TOKEN, { polling: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const isAdmin = (fromId) => !!ADMIN_ID && fromId === ADMIN_ID;

// ── safeEdit: retries on 429 ───────────────────────────────────────────────
async function safeEdit(chatId, msgId, text, extra = {}) {
  try {
    await bot.editMessageText(text, {
      chat_id: chatId,
      message_id: msgId,
      parse_mode: "Markdown",
      ...extra,
    });
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("429") || msg.includes("Too Many Requests")) {
      await sleep(2000);
      try {
        await bot.editMessageText(text, {
          chat_id: chatId,
          message_id: msgId,
          parse_mode: "Markdown",
          ...extra,
        });
      } catch { /* ignore second failure */ }
    }
  }
}

// ── Force subscribe check ──────────────────────────────────────────────────
async function checkMembership(userId, channel) {
  try {
    const member = await bot.getChatMember(channel, userId);
    return ["member", "administrator", "creator"].includes(member.status);
  } catch {
    // channel not found or bot not admin — treat as passed
    return true;
  }
}

async function getNotJoinedChannels(userId) {
  const { requiredChannels } = getState();
  const notJoined = [];
  for (const ch of requiredChannels) {
    const ok = await checkMembership(userId, ch);
    if (!ok) notJoined.push(ch);
  }
  return notJoined;
}

function channelUrl(ch) {
  if (ch.startsWith("@")) return `https://t.me/${ch.slice(1)}`;
  return `https://t.me/c/${ch.replace(/^-100/, "")}`;
}

async function sendJoinMessage(chatId, notJoined, giveawayTitle) {
  const buttons = notJoined.map((ch) => [
    { text: `📢 Join ${ch}`, url: channelUrl(ch) },
  ]);
  buttons.push([{ text: "✅ I joined all — Check again", callback_data: "check_joined" }]);

  await bot.sendMessage(
    chatId,
    `🎰 *${giveawayTitle}*\n\n` +
    `⚠️ *You must join all required channels first!*\n\n` +
    notJoined.map((ch, i) => `${i + 1}. ${ch}`).join("\n") +
    `\n\nAfter joining, tap the button below 👇`,
    {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: buttons },
    }
  ).catch(() => null);
}

// ── Random fake Telegram-looking ID ───────────────────────────────────────
function fakeId() {
  const len = Math.random() > 0.5 ? 10 : 9;
  let n = String(Math.floor(Math.random() * 9) + 1);
  for (let i = 1; i < len; i++) n += String(Math.floor(Math.random() * 10));
  return n;
}

function progressBar(pct) {
  const filled = Math.round(pct / 10);
  return "█".repeat(filled) + "░".repeat(10 - filled);
}

// ── Premium Animation ──────────────────────────────────────────────────────
async function runAnimation(chatId, participants, winners, title) {
  let sentMsg;
  try {
    sentMsg = await bot.sendMessage(chatId, `🎰 *${title}*\n\n_Preparing draw..._`, {
      parse_mode: "Markdown",
    });
  } catch (e) {
    console.error("Failed to send animation message:", e.message);
    return;
  }

  const mid = sentMsg.message_id;
  const totalParticipants = participants.length;

  // ── Stage 1: Progress bar 0% → 100% (6 steps × 1s = 6s) ─────────────
  for (const pct of [0, 20, 40, 60, 80, 100]) {
    await sleep(1000);
    await safeEdit(chatId, mid,
      `🎰 *${title}*\n\n` +
      `🔀 *Shuffling all entries...*\n\n` +
      `\`[${progressBar(pct)}]\` *${pct}%*\n\n` +
      `📋 Total entries: *${totalParticipants}*`
    );
  }

  await sleep(1000);

  // ── Stage 2: Rolling — counter 1 → totalParticipants (max 15 frames × 1s) ──
  const displayPool = [...participants];
  while (displayPool.length < 10) displayPool.push(fakeId());

  const spinEmojis = ["🌀", "⚡", "🔄", "🎡", "🎰", "⚡", "🌀", "🔄"];
  const totalSteps = Math.max(Math.min(totalParticipants, 15), 1);

  for (let i = 0; i < totalSteps; i++) {
    await sleep(1000);

    // Counter goes 1 → totalParticipants evenly
    const counter = totalSteps === 1
      ? totalParticipants
      : Math.round(1 + (i / (totalSteps - 1)) * (totalParticipants - 1));

    const spin = spinEmojis[i % spinEmojis.length];
    const pool = shuffle(displayPool);

    await safeEdit(chatId, mid,
      `🎰 *${title}*\n\n` +
      `${spin} *Rolling the wheel...*\n\n` +
      `   ${pool[0]}\n` +
      `   ${pool[1]}\n` +
      `▶▶ *${pool[2]}* ◀◀\n` +
      `   ${pool[3]}\n` +
      `   ${pool[4]}\n\n` +
      `🎯 Scanning: *${counter} / ${totalParticipants}*`
    );
  }

  await sleep(1000);

  // ── Stage 3: Slowing down (3 frames × 1.2s) ──────────────────────────
  const slowPool = shuffle([...participants]);
  for (let i = 0; i < Math.min(3, slowPool.length); i++) {
    await sleep(1200);
    await safeEdit(chatId, mid,
      `🎰 *${title}*\n\n` +
      `⏳ *Almost there...*\n\n` +
      `   ・・・・・・・\n` +
      `▶▶ *${slowPool[i]}* ◀◀\n` +
      `   ・・・・・・・\n\n` +
      `_Finding the lucky one..._`
    );
  }

  await sleep(1000);

  // ── Stage 4: Countdown 3 → 2 → 1 (3 × 1.5s) ─────────────────────────
  for (const num of ["3️⃣", "2️⃣", "1️⃣"]) {
    await safeEdit(chatId, mid,
      `🎰 *${title}*\n\n` +
      `🔒 *LOCKING IN WINNER...*\n\n` +
      `        ${num}\n\n` +
      `_Get ready..._`
    );
    await sleep(1500);
  }

  await sleep(600);

  // ── Stage 5: Winner reveal ────────────────────────────────────────────
  const trophies = ["🥇", "🥈", "🥉"];
  const winnerLines = [...winners]
    .sort((a, b) => a.position - b.position)
    .map((w) => {
      const trophy = trophies[w.position - 1] || `#${w.position}`;
      return `${trophy} *${w.name}*\n     ID: \`${w.userId}\``;
    })
    .join("\n\n");

  const finalText =
    `🎊🎊 *WINNER ANNOUNCEMENT* 🎊🎊\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━\n\n` +
    winnerLines +
    `\n\n━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🎉 *Congratulations!* 🎉\n` +
    `_${title}_`;

  try {
    await bot.editMessageText(finalText, {
      chat_id: chatId,
      message_id: mid,
      parse_mode: "Markdown",
    });
  } catch {
    await bot.sendMessage(chatId, finalText, { parse_mode: "Markdown" }).catch(() => null);
  }
}

// ── Winner resolution ──────────────────────────────────────────────────────
function resolveWinners(participants, registrantMap) {
  const s = getState();
  const slots = [...s.winnerSlots].sort((a, b) => a.position - b.position);
  const usedIds = new Set();

  if (slots.length === 0) {
    const picked = shuffle(participants)[0];
    return [{ position: 1, userId: picked, name: registrantMap.get(picked) || picked }];
  }

  const results = [];
  for (const slot of slots) {
    if (slot.isRandom) {
      const pool = participants.filter((p) => !usedIds.has(p));
      if (pool.length > 0) {
        const picked = shuffle(pool)[0];
        usedIds.add(picked);
        results.push({ position: slot.position, userId: picked, name: registrantMap.get(picked) || picked });
      }
    } else if (slot.userId) {
      usedIds.add(slot.userId);
      results.push({
        position: slot.position,
        userId: slot.userId,
        name: registrantMap.get(slot.userId) || slot.userId,
      });
    }
  }
  return results;
}

// ── Admin menu text ────────────────────────────────────────────────────────
function adminMenuText() {
  const s = getState();
  const regStatus = s.registrationOpen ? "✅ OPEN" : "🔴 CLOSED";
  const chList = s.requiredChannels.length
    ? s.requiredChannels.join(", ")
    : "None";
  return (
    `🎰 *Giveaway Bot — Admin Panel*\n\n` +
    `📌 *Title:* ${s.giveawayTitle}\n` +
    `👥 *Registration:* ${regStatus}\n` +
    `🙋 *Participants:* ${s.registrants.length}\n` +
    `🏆 *Winner slots:* ${s.winnerSlots.length}\n` +
    `📢 *Force join:* ${chList}\n\n` +
    `*Commands:*\n\n` +
    `⚙️ *Settings*\n` +
    `/title <name> — Set giveaway title\n` +
    `/open — Open registration\n` +
    `/close — Close registration\n\n` +
    `📢 *Force Subscribe*\n` +
    `/addchannel @channel — Add required channel\n` +
    `/removechannel @channel — Remove channel\n` +
    `/channels — List required channels\n\n` +
    `👥 *Participants*\n` +
    `/participants — View all registered users\n` +
    `/ids — Get all IDs (paste in group)\n` +
    `/deluser <id> — Remove a user\n` +
    `/clearusers — Clear ALL participants\n\n` +
    `🏆 *Winner Setup*\n` +
    `/winner <pos> <id> — Fix winner\n` +
    `/winner <pos> random — Random pick\n` +
    `/winners — View winner slots\n` +
    `/delwinner <pos> — Remove a slot\n` +
    `/clearwinners — Clear all slots\n\n` +
    `📊 *Results*\n` +
    `/results — Last draw results\n\n` +
    `🎯 *In Group*\n` +
    `/giveaway — Start the lucky draw`
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// COMMANDS
// ═══════════════════════════════════════════════════════════════════════════

bot.onText(/^\/start$/, async (msg) => {
  const chatId = msg.chat.id;
  const fromId = msg.from?.id;
  if (!fromId) return;

  if (isAdmin(fromId)) {
    await bot.sendMessage(chatId, adminMenuText(), { parse_mode: "Markdown" }).catch(() => null);
    return;
  }

  if (msg.chat.type !== "private") return;

  const state = getState();

  if (!state.registrationOpen) {
    await bot.sendMessage(chatId, "⏳ No active giveaway right now. Check back later!").catch(() => null);
    return;
  }

  // Force subscribe check
  if (state.requiredChannels.length > 0) {
    const notJoined = await getNotJoinedChannels(fromId);
    if (notJoined.length > 0) {
      await sendJoinMessage(chatId, notJoined, state.giveawayTitle);
      return;
    }
  }

  const already = state.registrants.find((r) => r.userId === String(fromId));
  if (already) {
    await bot.sendMessage(
      chatId,
      `✅ Already registered!\n\n*Name:* ${already.name}\n*Your ID:* \`${already.userId}\`\n\nGood luck! 🍀`,
      { parse_mode: "Markdown" }
    ).catch(() => null);
    return;
  }

  registrationSessions.set(fromId, { step: "awaiting_name" });
  await bot.sendMessage(
    chatId,
    `🎰 *Welcome to ${state.giveawayTitle}!*\n\nPlease enter your *full name* to register:`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

// ── Callback: "I joined all" button ───────────────────────────────────────
bot.on("callback_query", async (query) => {
  const fromId = query.from?.id;
  const chatId = query.message?.chat?.id;
  const msgId = query.message?.message_id;
  if (!fromId || !chatId) return;

  if (query.data === "check_joined") {
    const state = getState();

    // Answer callback to remove loading spinner
    await bot.answerCallbackQuery(query.id, { text: "Checking..." }).catch(() => null);

    const notJoined = await getNotJoinedChannels(fromId);

    if (notJoined.length > 0) {
      // Still not joined some
      const buttons = notJoined.map((ch) => [
        { text: `📢 Join ${ch}`, url: channelUrl(ch) },
      ]);
      buttons.push([{ text: "✅ I joined all — Check again", callback_data: "check_joined" }]);

      await safeEdit(
        chatId, msgId,
        `🎰 *${state.giveawayTitle}*\n\n` +
        `❌ *Still not joined:*\n\n` +
        notJoined.map((ch, i) => `${i + 1}. ${ch}`).join("\n") +
        `\n\nJoin and tap the button again 👇`,
        { reply_markup: { inline_keyboard: buttons } }
      );
      return;
    }

    // All joined — delete join message, proceed to register
    try {
      await bot.deleteMessage(chatId, msgId);
    } catch { /* ignore */ }

    const already = state.registrants.find((r) => r.userId === String(fromId));
    if (already) {
      await bot.sendMessage(
        chatId,
        `✅ Already registered!\n\n*Name:* ${already.name}\n*Your ID:* \`${already.userId}\`\n\nGood luck! 🍀`,
        { parse_mode: "Markdown" }
      ).catch(() => null);
      return;
    }

    registrationSessions.set(fromId, { step: "awaiting_name" });
    await bot.sendMessage(
      chatId,
      `✅ *All channels joined!*\n\n🎰 *Welcome to ${state.giveawayTitle}!*\n\nPlease enter your *full name* to register:`,
      { parse_mode: "Markdown" }
    ).catch(() => null);
  }
});

bot.onText(/^\/admin$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  await bot.sendMessage(msg.chat.id, adminMenuText(), { parse_mode: "Markdown" }).catch(() => null);
});

bot.onText(/^\/title (.+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const title = match?.[1]?.trim();
  if (!title) return;
  setGiveawayTitle(title);
  await bot.sendMessage(msg.chat.id, `✅ Title set: *${title}*`, { parse_mode: "Markdown" }).catch(() => null);
});

bot.onText(/^\/open$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  setRegistrationOpen(true);
  await bot.sendMessage(msg.chat.id, "✅ Registration is now *OPEN*. Users can /start to register.", { parse_mode: "Markdown" }).catch(() => null);
});

bot.onText(/^\/close$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  setRegistrationOpen(false);
  await bot.sendMessage(msg.chat.id, "🔴 Registration is now *CLOSED*.", { parse_mode: "Markdown" }).catch(() => null);
});

// ── Force Subscribe Commands ───────────────────────────────────────────────
bot.onText(/^\/addchannel (.+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const input = match?.[1]?.trim();
  if (!input) return;

  const result = addChannel(input);
  if (!result) {
    await bot.sendMessage(
      msg.chat.id,
      `⚠️ Invalid or already added: \`${input}\`\n\nUse format: \`@channelname\``,
      { parse_mode: "Markdown" }
    ).catch(() => null);
    return;
  }

  const s = getState();
  const list = s.requiredChannels.map((c, i) => `${i + 1}. ${c}`).join("\n");
  await bot.sendMessage(
    msg.chat.id,
    `✅ Channel added: *${result}*\n\n📢 *Required channels (${s.requiredChannels.length}):*\n${list}`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

bot.onText(/^\/removechannel (.+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const input = match?.[1]?.trim();
  if (!input) return;

  const removed = removeChannel(input);
  if (!removed) {
    await bot.sendMessage(msg.chat.id, `⚠️ Channel not found: \`${input}\``, { parse_mode: "Markdown" }).catch(() => null);
    return;
  }

  const s = getState();
  const list = s.requiredChannels.length
    ? s.requiredChannels.map((c, i) => `${i + 1}. ${c}`).join("\n")
    : "_No channels required_";
  await bot.sendMessage(
    msg.chat.id,
    `✅ Channel removed.\n\n📢 *Remaining (${s.requiredChannels.length}):*\n${list}`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

bot.onText(/^\/channels$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  const s = getState();
  if (!s.requiredChannels.length) {
    await bot.sendMessage(
      msg.chat.id,
      "📢 No required channels set.\n\nAdd with:\n`/addchannel @channelname`",
      { parse_mode: "Markdown" }
    ).catch(() => null);
    return;
  }
  const list = s.requiredChannels.map((c, i) => `${i + 1}. ${c}`).join("\n");
  await bot.sendMessage(
    msg.chat.id,
    `📢 *Required channels (${s.requiredChannels.length}):*\n\n${list}\n\nRemove with:\n\`/removechannel @channelname\``,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

// ── Participant Commands ───────────────────────────────────────────────────
bot.onText(/^\/participants$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  const s = getState();
  if (!s.registrants.length) {
    await bot.sendMessage(msg.chat.id, "No participants registered yet.").catch(() => null);
    return;
  }
  const lines = s.registrants.map(
    (r, i) => `${i + 1}. *${r.name}* — \`${r.userId}\`${r.username ? ` (@${r.username})` : ""}`
  );
  let chunk = `👥 *Participants (${s.registrants.length}):*\n\n`;
  for (const line of lines) {
    if ((chunk + "\n" + line).length > 4000) {
      await bot.sendMessage(msg.chat.id, chunk, { parse_mode: "Markdown" }).catch(() => null);
      await sleep(300);
      chunk = line;
    } else {
      chunk += "\n" + line;
    }
  }
  if (chunk) await bot.sendMessage(msg.chat.id, chunk, { parse_mode: "Markdown" }).catch(() => null);
});

bot.onText(/^\/ids$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  const s = getState();
  if (!s.registrants.length) {
    await bot.sendMessage(msg.chat.id, "No participants yet.").catch(() => null);
    return;
  }
  const ids = s.registrants.map((r) => r.userId).join("\n");
  await bot.sendMessage(
    msg.chat.id,
    `📋 *${s.registrants.length} Participant IDs:*\n\nPaste in group after /giveaway:\n\n\`\`\`\n${ids}\n\`\`\``,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

bot.onText(/^\/deluser (.+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const uid = match?.[1]?.trim();
  if (!uid) return;
  removeRegistrant(uid);
  await bot.sendMessage(msg.chat.id, `✅ User \`${uid}\` removed.`, { parse_mode: "Markdown" }).catch(() => null);
});

bot.onText(/^\/clearusers$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  clearRegistrants();
  await bot.sendMessage(msg.chat.id, "🗑️ All participants cleared.").catch(() => null);
});

// ── Winner Commands ────────────────────────────────────────────────────────
bot.onText(/^\/winner (\d+) (.+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const pos = parseInt(match?.[1] || "0", 10);
  const val = match?.[2]?.trim();
  if (!pos || !val) {
    await bot.sendMessage(msg.chat.id, "Usage:\n/winner 1 713914937\n/winner 2 random").catch(() => null);
    return;
  }
  const isRandom = val.toLowerCase() === "random";
  setWinnerSlot({ position: pos, userId: isRandom ? null : val, isRandom });
  const trophies = ["🥇", "🥈", "🥉"];
  const trophy = trophies[pos - 1] || `#${pos}`;
  await bot.sendMessage(
    msg.chat.id,
    isRandom
      ? `${trophy} Position ${pos} → *Random pick* 🎲`
      : `${trophy} Position ${pos} → \`${val}\` (fixed)`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

bot.onText(/^\/winners$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  const s = getState();
  if (!s.winnerSlots.length) {
    await bot.sendMessage(
      msg.chat.id,
      "No winner slots set. Next draw will be fully random.\n\n/winner 1 <id>\n/winner 2 random"
    ).catch(() => null);
    return;
  }
  const trophies = ["🥇", "🥈", "🥉"];
  const lines = s.winnerSlots.map(
    (slot) => `${trophies[slot.position - 1] || `#${slot.position}`} Position ${slot.position}: ${
      slot.isRandom ? "🎲 Random" : `\`${slot.userId}\` (fixed)`
    }`
  );
  await bot.sendMessage(
    msg.chat.id,
    `🏆 *Pre-selected Winners:*\n\n${lines.join("\n")}`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

bot.onText(/^\/delwinner (\d+)$/, async (msg, match) => {
  if (!isAdmin(msg.from?.id)) return;
  const pos = parseInt(match?.[1] || "0", 10);
  if (!pos) return;
  removeWinnerSlot(pos);
  await bot.sendMessage(msg.chat.id, `✅ Position ${pos} removed.`).catch(() => null);
});

bot.onText(/^\/clearwinners$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  clearWinners();
  await bot.sendMessage(msg.chat.id, "🗑️ All winner slots cleared.").catch(() => null);
});

bot.onText(/^\/results$/, async (msg) => {
  if (!isAdmin(msg.from?.id)) return;
  const s = getState();
  if (!s.lastResults.length) {
    await bot.sendMessage(msg.chat.id, "No draw run yet.").catch(() => null);
    return;
  }
  const trophies = ["🥇", "🥈", "🥉"];
  const lines = [...s.lastResults]
    .sort((a, b) => a.position - b.position)
    .map((r) => `${trophies[r.position - 1] || `#${r.position}`} *${r.name}*  |  \`${r.userId}\``);
  await bot.sendMessage(
    msg.chat.id,
    `📊 *Last Draw Results:*\n\n${lines.join("\n")}`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

// ── /giveaway ──────────────────────────────────────────────────────────────
bot.onText(/^\/giveaway(@\w+)?$/, async (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(msg.from?.id)) {
    await bot.sendMessage(chatId, "⛔ Only admin can start a draw.").catch(() => null);
    return;
  }
  if (msg.chat.type === "private") {
    await bot.sendMessage(chatId, "⚠️ Use /giveaway in a group chat.").catch(() => null);
    return;
  }
  setAwaitingParticipants(true, chatId);
  await bot.sendMessage(
    chatId,
    `🎰 *Giveaway Draw is Starting!*\n\nAdmin, send all participant IDs — one per line in a *single message*.\n\n_Use /ids in my DM to copy all registered IDs_`,
    { parse_mode: "Markdown" }
  ).catch(() => null);
});

// ── General message handler ────────────────────────────────────────────────
bot.on("message", async (msg) => {
  const fromId = msg.from?.id;
  const chatId = msg.chat.id;
  if (!fromId || !msg.text || msg.text.startsWith("/")) return;

  // Admin multi-step flows
  if (isAdmin(fromId) && msg.chat.type === "private") {
    const session = adminSessions.get(fromId);
    if (session?.step === "awaiting_title") {
      adminSessions.delete(fromId);
      setGiveawayTitle(msg.text.trim());
      await bot.sendMessage(chatId, `✅ Title updated: *${msg.text.trim()}*`, { parse_mode: "Markdown" }).catch(() => null);
      return;
    }
  }

  // User registration flow
  if (msg.chat.type === "private" && !isAdmin(fromId)) {
    const session = registrationSessions.get(fromId);
    if (session?.step === "awaiting_name") {
      const name = msg.text.trim();
      if (name.length < 2) {
        await bot.sendMessage(chatId, "⚠️ Please enter a valid name (at least 2 characters).").catch(() => null);
        return;
      }
      registrationSessions.delete(fromId);
      const userId = String(fromId);
      const added = addRegistrant({
        userId,
        name,
        username: msg.from?.username || null,
        registeredAt: new Date().toISOString(),
      });
      if (!added) {
        await bot.sendMessage(chatId, `✅ Already registered, *${name}*! Good luck 🍀`, { parse_mode: "Markdown" }).catch(() => null);
        return;
      }
      await bot.sendMessage(
        chatId,
        `✅ *Registration Successful!*\n\n👤 Name: *${name}*\n🆔 Your ID: \`${userId}\`\n\nGood luck in the draw! 🍀`,
        { parse_mode: "Markdown" }
      ).catch(() => null);
      console.log(`New registrant: ${name} (${userId})`);
      return;
    }
  }

  // Admin sends IDs in group after /giveaway
  const state = getState();
  if (state.awaitingParticipants && state.activeChatId === chatId && isAdmin(fromId)) {
    const lines = msg.text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length < 1) {
      await bot.sendMessage(chatId, "⚠️ Send at least 1 participant ID.").catch(() => null);
      return;
    }

    setAwaitingParticipants(false, null);
    const registrantMap = new Map(state.registrants.map((r) => [r.userId, r.name]));
    const winners = resolveWinners(lines, registrantMap);
    setLastResults(winners);
    await runAnimation(chatId, lines, winners, state.giveawayTitle);
  }
});

bot.on("polling_error", (err) => {
  console.warn("Polling error (suppressed):", err.message);
});

console.log("✅ Giveaway bot started!");
