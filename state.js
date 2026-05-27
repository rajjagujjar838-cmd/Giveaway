const fs = require("fs");
const path = require("path");

const STATE_FILE = path.join(__dirname, "../giveaway_data.json");

const defaultState = {
  winnerSlots: [],
  awaitingParticipants: false,
  activeChatId: null,
  lastResults: [],
  giveawayTitle: "Lucky Draw",
  registrationOpen: false,
  registrants: [],
  requiredChannels: [], // force subscribe channels
};

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf-8");
      return { ...defaultState, ...JSON.parse(raw) };
    }
  } catch {}
  return { ...defaultState };
}

function saveState() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
  } catch {}
}

const state = loadState();

const registrationSessions = new Map();
const adminSessions = new Map();

function getState() {
  return {
    ...state,
    winnerSlots: [...state.winnerSlots],
    registrants: [...state.registrants],
    lastResults: [...state.lastResults],
    requiredChannels: [...state.requiredChannels],
  };
}

function setWinnerSlot(slot) {
  const idx = state.winnerSlots.findIndex((s) => s.position === slot.position);
  if (idx >= 0) state.winnerSlots[idx] = slot;
  else state.winnerSlots.push(slot);
  state.winnerSlots.sort((a, b) => a.position - b.position);
  saveState();
}

function removeWinnerSlot(position) {
  state.winnerSlots = state.winnerSlots.filter((s) => s.position !== position);
  saveState();
}

function setGiveawayTitle(title) {
  state.giveawayTitle = title;
  saveState();
}

function setRegistrationOpen(open) {
  state.registrationOpen = open;
  saveState();
}

function addRegistrant(r) {
  const exists = state.registrants.find((x) => x.userId === r.userId);
  if (exists) return false;
  state.registrants.push(r);
  saveState();
  return true;
}

function removeRegistrant(userId) {
  state.registrants = state.registrants.filter((r) => r.userId !== userId);
  saveState();
}

function clearRegistrants() {
  state.registrants = [];
  saveState();
}

function setAwaitingParticipants(value, chatId) {
  state.awaitingParticipants = value;
  state.activeChatId = chatId;
}

function setLastResults(results) {
  state.lastResults = results;
  saveState();
}

function clearWinners() {
  state.winnerSlots = [];
  state.lastResults = [];
  saveState();
}

function addChannel(channel) {
  // normalize: always store as @username or -100xxxx
  const normalized = normalizeChannel(channel);
  if (!normalized) return false;
  if (state.requiredChannels.includes(normalized)) return false;
  state.requiredChannels.push(normalized);
  saveState();
  return normalized;
}

function removeChannel(channel) {
  const normalized = normalizeChannel(channel);
  if (!normalized) return false;
  const before = state.requiredChannels.length;
  state.requiredChannels = state.requiredChannels.filter((c) => c !== normalized);
  saveState();
  return state.requiredChannels.length < before;
}

function normalizeChannel(input) {
  if (!input) return null;
  const s = input.trim();
  // numeric ID like -1001234567890
  if (/^-?\d+$/.test(s)) return s;
  // @username
  if (s.startsWith("@")) return s.toLowerCase();
  // username without @
  if (/^[a-zA-Z]/.test(s)) return "@" + s.toLowerCase();
  return null;
}

module.exports = {
  getState,
  setWinnerSlot,
  removeWinnerSlot,
  setGiveawayTitle,
  setRegistrationOpen,
  addRegistrant,
  removeRegistrant,
  clearRegistrants,
  setAwaitingParticipants,
  setLastResults,
  clearWinners,
  addChannel,
  removeChannel,
  normalizeChannel,
  registrationSessions,
  adminSessions,
};
