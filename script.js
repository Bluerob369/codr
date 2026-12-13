const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
const ACCOUNT_KEY = "codr_account";
const PLAN_KEY = "codr_plan";
const CONVERSATION_KEY = "codr.conversation.v1"; // legacy, read-only
const CHATS_KEY = "codr_chats";
const ACTIVE_CHAT_KEY = "codr_active_chat";
const MODEL_KEY = "codr_model";
const MODE_KEY = "codr_mode";
const FOLDERS_KEY = "codr_folders";
const FREE_TOKEN_LIMIT = 1000;
const PRO_TOKEN_LIMIT = 3000;
const SEEDED_OWNER = Object.freeze({ username: "Bluerob369", role: "owner", tokens: Infinity });
const LEGACY_OWNER_USERNAME = "Bluerob366";
const MODES = ["chat", "maths", "code"];
const MODEL_TIERS = Object.freeze({
  lite: Object.freeze({ label: "Lite", modelId: "HuggingFaceTB/SmolLM2-135M-Instruct", cost: 1 }),
  standard: Object.freeze({ label: "Standard", modelId: "HuggingFaceTB/SmolLM2-360M-Instruct", cost: 2 }),
  // Check this id exists on huggingface.co before shipping.
  heavy: Object.freeze({ label: "Heavy", modelId: "onnx-community/Llama-3.2-1B-Instruct", cost: 5 })
});
const BASE_SYSTEM_PROMPT = "You are Codr, an AI made by Bluerob369. Answer in 1 to 3 short sentences unless asked for more. Stay on topic. Never repeat yourself. Do not ask follow-up questions. If you don't know, say \"not sure\".";

const page = document.body.dataset.page;
const accountControls = document.getElementById("account-controls");
const accountName = document.getElementById("account-name");
const accountUsername = document.getElementById("account-username");
const proBadge = document.getElementById("pro-badge");
const tokenBalance = document.getElementById("token-balance");
const notice = document.getElementById("notice") || document.getElementById("account-notice");

const accountForm = document.getElementById("account-form");
const accountSetup = document.getElementById("account-setup");
const accountDashboard = document.getElementById("account-dashboard");
const usernameInput = document.getElementById("username-input");
const displayNameInput = document.getElementById("display-name-input");
const accountError = document.getElementById("account-error");
const accountPageName = document.getElementById("account-page-name");
const accountPageUsername = document.getElementById("account-page-username");
const accountPagePro = document.getElementById("account-page-pro");
const accountPageBalance = document.getElementById("account-page-balance");
const accountPagePlan = document.getElementById("account-page-plan");
const freeCurrentBadge = document.getElementById("free-current-badge");
const proCurrentBadge = document.getElementById("pro-current-badge");
const subscribeButton = document.getElementById("subscribe-button");
const deleteAccountButton = document.getElementById("delete-account");
const upgradeError = document.getElementById("upgrade-error"); // only exists on account.html

let plan = loadPlan();
let account = loadAccount();
let generator = null;

/* ---------- background worker (runs the model) ---------- */

let worker = null;
const requests = new Map();
let nextRequestId = 1;

function getWorker() {
  if (worker) return worker;
  worker = new Worker("./worker.js?v=codr-5", { type: "module" });
  worker.addEventListener("message", (event) => {
    const msg = event.data;
    const req = requests.get(msg.id);
    if (!req) return;
    if (msg.type === "progress") req.onProgress?.(msg.info);
    else if (msg.type === "chunk") req.onChunk?.(msg.text);
    else if (msg.type === "loaded" || msg.type === "done") {
      requests.delete(msg.id);
      req.resolve(msg);
    } else if (msg.type === "error") {
      requests.delete(msg.id);
      req.reject(new Error(msg.message));
    }
  });
  worker.addEventListener("error", (event) => {
    for (const req of requests.values()) req.reject(new Error(event.message || "The model worker crashed."));
    requests.clear();
  });
  return worker;
}

function callWorker(message, handlers = {}) {
  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    requests.set(id, { resolve, reject, ...handlers });
    getWorker().postMessage({ ...message, id });
  });
}

async function generateInWorker(chatMessages, options, onChunk) {
  const result = await callWorker({ type: "generate", messages: chatMessages, options }, { onChunk });
  return result.text;
}
let messages = [];
let chats = [];
let activeChatId = null;
let selectedImageDataUrl = "";
let isGenerating = false;
let folders = [];
const closedFolders = new Set();

const fmt = (n) => new Intl.NumberFormat().format(n);

function showNotice(message) {
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
}
function hideNotice() {
  if (!notice) return;
  notice.textContent = "";
  notice.hidden = true;
}
function setUpgradeError(message) {
  if (!upgradeError) {
    if (message) showNotice(message);
    return;
  }
  upgradeError.textContent = message || "";
  upgradeError.hidden = !message;
}

/* ---------- storage: account + plan ---------- */

function serializeAccount(value) {
  return JSON.stringify(value, (_k, v) => (v === Infinity ? "Infinity" : v));
}

function loadPlan() {
  try {
    return localStorage.getItem(PLAN_KEY) === "pro" ? "pro" : "free";
  } catch (error) {
    console.error("Could not read the saved plan:", error);
    return "free";
  }
}

function loadAccount() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || "null");
    if (!saved) return null;
    if (typeof saved.username !== "string" || typeof saved.displayName !== "string") {
      throw new Error("Saved account details are incomplete.");
    }
    const lower = saved.username.toLocaleLowerCase();
    const ownerAccount = {
      username: SEEDED_OWNER.username,
      displayName: saved.displayName,
      role: SEEDED_OWNER.role,
      tokens: SEEDED_OWNER.tokens
    };
    if (lower === LEGACY_OWNER_USERNAME.toLocaleLowerCase()) {
      saveAccount(ownerAccount);
      return ownerAccount;
    }
    if (saved.role === SEEDED_OWNER.role || lower === SEEDED_OWNER.username.toLocaleLowerCase()) {
      return ownerAccount;
    }
    const limit = plan === "pro" ? PRO_TOKEN_LIMIT : FREE_TOKEN_LIMIT;
    const savedTokens = Number(saved.tokens);
    return {
      username: saved.username,
      displayName: saved.displayName,
      role: "user",
      tokens: Number.isFinite(savedTokens) ? Math.min(limit, Math.max(0, Math.floor(savedTokens))) : limit
    };
  } catch (error) {
    console.error("Could not restore the saved account:", error);
    showNotice("Codr couldn't restore your account from this browser. Please create it again.");
    return null;
  }
}

function saveAccount(value = account) {
  try {
    localStorage.setItem(ACCOUNT_KEY, serializeAccount(value));
    return true;
  } catch (error) {
    console.error("Could not save the account:", error);
    showNotice("Codr couldn't save your account or token balance. Check your browser's storage settings.");
    return false;
  }
}

function isOwner() {
  return account?.role === SEEDED_OWNER.role;
}
function tokenLimit() {
  return plan === "pro" ? PRO_TOKEN_LIMIT : FREE_TOKEN_LIMIT;
}

/* ---------- storage: chats ---------- */

function loadLegacyConversation() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONVERSATION_KEY) || "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
  } catch (error) {
    return [];
  }
}

function createChatRecord(chatMessages = [], model = getSelectedTierKey(), mode = getSelectedMode()) {
  const firstUser = chatMessages.find((m) => m.role === "user");
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    title: firstUser ? firstUser.content.slice(0, 30) : "New chat",
    messages: chatMessages,
    model,
    mode,
    timestamp: Date.now()
  };
}

function loadChats() {
  try {
    const saved = JSON.parse(localStorage.getItem(CHATS_KEY) || "null");
    if (saved !== null && !Array.isArray(saved)) throw new Error("Saved chats are not a list.");
    chats = Array.isArray(saved)
      ? saved.filter((c) => c && typeof c.id === "string" && Array.isArray(c.messages))
      : [];
    if (chats.length === 0) chats.push(createChatRecord(loadLegacyConversation()));
    try {
      const savedFolders = JSON.parse(localStorage.getItem(FOLDERS_KEY) || "[]");
      folders = Array.isArray(savedFolders) ? savedFolders.filter((f) => typeof f === "string") : [];
    } catch (error) {
      folders = [];
    }

    const savedActiveId = localStorage.getItem(ACTIVE_CHAT_KEY);
    activeChatId = chats.some((c) => c.id === savedActiveId) ? savedActiveId : chats[0].id;
    messages = chats.find((c) => c.id === activeChatId).messages;
    renderChatList();
  } catch (error) {
    console.error("Could not restore chat history:", error);
    showNotice("Codr couldn't restore your chat history from this browser.");
    chats = [createChatRecord()];
    activeChatId = chats[0].id;
    messages = chats[0].messages;
  }
}

function saveChats() {
  try {
    const activeChat = chats.find((c) => c.id === activeChatId);
    if (activeChat) {
      activeChat.messages = messages;
      activeChat.model = getSelectedTierKey();
      activeChat.mode = getSelectedMode();
      activeChat.timestamp = Date.now();
      if (!activeChat.customTitle) {
        const firstUser = messages.find((m) => m.role === "user");
        activeChat.title = firstUser ? firstUser.content.slice(0, 30) : "New chat";
      }
    }
    // Images are kept in memory only; saving them would fill localStorage.
    const lean = chats.map((c) => ({
      ...c,
      messages: c.messages.map(({ image, ...rest }) => (image ? { ...rest, hadImage: true } : rest))
    }));
    localStorage.setItem(CHATS_KEY, JSON.stringify(lean));
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
    if (activeChatId) localStorage.setItem(ACTIVE_CHAT_KEY, activeChatId);
    renderChatList();
  } catch (error) {
    console.error("Could not save chat history:", error);
    showNotice("Codr couldn't save your chat history. Check your browser's storage settings.");
  }
}

/* ---------- model tier + mode ---------- */

function getSelectedTierKey() {
  try {
    const saved = localStorage.getItem(MODEL_KEY);
    return Object.hasOwn(MODEL_TIERS, saved) ? saved : "lite";
  } catch (error) {
    return "lite";
  }
}
function getSelectedTier() {
  return MODEL_TIERS[getSelectedTierKey()];
}
function getSelectedMode() {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return MODES.includes(mode) ? mode : "chat";
  } catch (error) {
    return "chat";
  }
}

function getGenerationOptions(mode) {
  const maxTokens = { chat: 120, maths: 200, code: 320 }[mode] || 120;
  return {
    max_new_tokens: maxTokens,
    do_sample: true,
    temperature: mode === "chat" ? 0.4 : 0.3,
    top_p: 0.9,
    repetition_penalty: 1.15
  };
}

function getModeSystemPrompt(mode = getSelectedMode()) {
  let prompt = BASE_SYSTEM_PROMPT;
  if (mode === "maths") {
    prompt += " Show step-by-step working. Use clear equations and write multiplication with ×. Put the final answer on the last line in bold.";
  }
  if (mode === "code") {
    prompt += " Always respond with code. Use proper syntax and include comments. Put every response inside fenced markdown code blocks.";
  }
  return prompt;
}

// Pro unlocks Standard and Heavy. Owner unlocks everything.
function canUseTier(tierKey) {
  if (isOwner()) return true;
  if (tierKey === "lite") return true;
  return plan === "pro";
}

function updateTierButtons(selectedKey = getSelectedTierKey()) {
  document.querySelectorAll(".tier-button").forEach((button) => {
    const selected = button.dataset.tier === selectedKey;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function setSelectedMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch (error) {
    console.error("Could not save the response mode:", error);
  }
  document.querySelectorAll(".mode-button").forEach((button) => {
    const selected = button.dataset.mode === mode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

/* ---------- account UI ---------- */

function currentBalanceLabel() {
  if (isOwner()) return "Tokens: ∞";
  return `Tokens: ${fmt(account.tokens)}/${fmt(tokenLimit())}`;
}

function updateBalanceStyles(element) {
  if (!element) return;
  element.classList.remove("good", "warning", "critical");
  if (isOwner()) element.classList.add("good");
  else element.classList.add(account.tokens > 100 ? "good" : account.tokens >= 50 ? "warning" : "critical");
}

function updateAccountDisplay() {
  if (accountControls) accountControls.hidden = !account;
  if (account && accountName && accountUsername && tokenBalance) {
    accountName.textContent = account.displayName || account.username;
    accountUsername.textContent = `@${account.username}`;
    tokenBalance.textContent = currentBalanceLabel();
    updateBalanceStyles(tokenBalance);
    if (proBadge) proBadge.hidden = plan !== "pro";
  }

  if (!accountPageName) return;
  if (!account) {
    accountSetup.hidden = false;
    accountDashboard.hidden = true;
    subscribeButton.disabled = true;
    return;
  }
  accountSetup.hidden = true;
  accountDashboard.hidden = false;
  accountPageName.textContent = account.displayName || account.username;
  accountPageUsername.textContent = `@${account.username}`;
  accountPageBalance.textContent = isOwner() ? "∞ tokens" : `${fmt(account.tokens)} / ${fmt(tokenLimit())}`;
  accountPagePlan.textContent = isOwner()
    ? "Owner · unlimited tokens"
    : `${plan === "pro" ? "Pro" : "Free"} plan · ${fmt(tokenLimit())} tokens/month`;
  accountPagePro.hidden = plan !== "pro";
  freeCurrentBadge.hidden = plan !== "free";
  proCurrentBadge.hidden = plan !== "pro";
  updateBalanceStyles(accountPageBalance);
  subscribeButton.disabled = false;
}

/* ---------- loading UI ---------- */

function updateProgress(info) {
  const progressBar = document.getElementById("progress-bar");
  const progressFill = document.getElementById("progress-fill");
  const loadingStatus = document.getElementById("loading-status");
  let percent = info.progress;
  if (typeof info.loaded === "number" && typeof info.total === "number" && info.total > 0) {
    percent = (info.loaded / info.total) * 100;
  }
  if (typeof percent !== "number" || !Number.isFinite(percent)) return;
  const progress = Math.max(0, Math.min(100, Math.round(percent)));
  progressFill.style.width = `${progress}%`;
  progressBar.setAttribute("aria-valuenow", String(progress));
  loadingStatus.textContent = `Loading your local AI model… ${progress}%`;
}

function setModelStatus(label, state = "") {
  const modelStatus = document.getElementById("model-status");
  if (!modelStatus) return;
  modelStatus.querySelector(".status-label").textContent = label;
  modelStatus.className = `model-status ${state}`.trim();
}

/* ---------- tokens + composer ---------- */

function estimateTokens(text) {
  const words = text.trim().match(/\S+/g);
  return words ? Math.ceil(words.length * 1.3) : 0;
}

function deductTokens(amount) {
  if (isOwner() || amount <= 0) return;
  account.tokens = Math.max(0, account.tokens - amount);
  saveAccount();
  updateAccountDisplay();
}

function updateComposerState(focus = false) {
  const composer = document.getElementById("composer");
  if (!composer) return;
  const messageInput = document.getElementById("message-input");
  const sendButton = document.getElementById("send-button");
  const attachButton = document.getElementById("attach-button");
  const clearButton = document.getElementById("clear-chat");
  const quotaMessage = document.getElementById("quota-message");
  const canSend = Boolean(
    generator
    && account
    && canUseTier(getSelectedTierKey())
    && (isOwner() || account.tokens >= getSelectedTier().cost)
    && !isGenerating
  );
  messageInput.disabled = !canSend;
  sendButton.disabled = !canSend;
  attachButton.disabled = !canSend;
  clearButton.disabled = !generator || isGenerating;
  sendButton.classList.toggle("thinking", isGenerating);
  quotaMessage.hidden = !account || isOwner() || account.tokens > 0;
  // Only grab focus on desktop, and only when asked (avoids popping the phone keyboard).
  if (canSend && focus && window.matchMedia("(hover: hover)").matches) messageInput.focus();
}

/* ---------- reply cleanup + rendering ---------- */

// Light cleanup for Chat mode only. Keeps newlines and doesn't touch code or maths.
function cleanChatReply(text) {
  text = text.replace(/I'm (not )?a chatbot[^.]*\./gi, "I'm Codr.");
  text = text.replace(/designed to help with inquiries/gi, "made by Bluerob369");
  const lines = text.split("\n");
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const key = line.toLowerCase().replace(/\s+/g, " ").trim();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(line);
  }
  let result = out.join("\n").trim();
  const complete = result.match(/^[\s\S]*[.!?]/);
  if (complete && complete[0].length > result.length * 0.5) result = complete[0];
  return result;
}

function cleanReply(text, mode) {
  return mode === "chat" ? cleanChatReply(text) : text.trim();
}

function renderReply(body, text, mode) {
  if (mode === "code") renderCodeResponse(body, text);
  else if (mode === "maths") renderMathResponse(body, text);
  else body.textContent = text;
}

function renderConversation(list) {
  const conversation = document.getElementById("conversation");
  const welcomeMessage = document.getElementById("welcome-message");
  conversation.querySelectorAll(".message-row").forEach((row) => row.remove());
  welcomeMessage.hidden = list.length > 0;
  for (const message of list) {
    const { body } = appendMessage(message.role, message.content, message.image);
    if (message.role === "assistant") renderReply(body, message.content, message.mode || "chat");
  }
  conversation.scrollTop = conversation.scrollHeight;
}

/* ---------- history sidebar: menu, rename, folders ---------- */

function closeChatMenu() {
  document.getElementById("chat-menu")?.remove();
}
document.addEventListener("click", closeChatMenu);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeChatMenu(); });

function openMenu(anchor, items) {
  closeChatMenu();
  const menu = document.createElement("div");
  menu.id = "chat-menu";
  menu.className = "chat-menu";
  menu.setAttribute("role", "menu");
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `chat-menu-item${item.danger ? " danger" : ""}`;
    button.setAttribute("role", "menuitem");
    button.textContent = item.label;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      closeChatMenu();
      item.run();
    });
    menu.append(button);
  }
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8));
  const top = Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8);
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}

function autoTitle(chat) {
  const firstUser = chat.messages.find((m) => m.role === "user");
  return firstUser ? firstUser.content.slice(0, 30) : "New chat";
}

function renameChat(chat) {
  const name = window.prompt("Rename chat", chat.title || "");
  if (name === null) return;
  const title = name.trim();
  if (title) {
    chat.title = title.slice(0, 60);
    chat.customTitle = true;
  } else {
    chat.title = autoTitle(chat);
    chat.customTitle = false;
  }
  saveChats();
}

function moveChat(chat, folder) {
  chat.folder = folder;
  if (folder && !folders.includes(folder)) folders.push(folder);
  if (folder) closedFolders.delete(folder);
  saveChats();
}

function newFolderFor(chat) {
  const name = window.prompt("Folder name");
  const folder = name?.trim().slice(0, 30);
  if (!folder) return;
  moveChat(chat, folder);
}

function renameFolder(oldName) {
  const name = window.prompt("Rename folder", oldName)?.trim().slice(0, 30);
  if (!name || name === oldName || folders.includes(name)) return;
  folders = folders.map((f) => (f === oldName ? name : f));
  chats.forEach((c) => { if (c.folder === oldName) c.folder = name; });
  saveChats();
}

function deleteFolder(name) {
  folders = folders.filter((f) => f !== name);
  chats.forEach((c) => { if (c.folder === name) c.folder = ""; });
  saveChats();
}

function chatMenuItems(chat) {
  const items = [{ label: "Rename", run: () => renameChat(chat) }];
  for (const folder of folders) {
    if (folder !== chat.folder) items.push({ label: `Move to ${folder}`, run: () => moveChat(chat, folder) });
  }
  items.push({ label: "New folder…", run: () => newFolderFor(chat) });
  if (chat.folder) items.push({ label: "Remove from folder", run: () => moveChat(chat, "") });
  items.push({ label: "Delete", danger: true, run: () => deleteChat(chat.id) });
  return items;
}

function makeChatItem(chat) {
  const item = document.createElement("div");
  item.className = `chat-history-item${chat.id === activeChatId ? " active" : ""}`;

  const openButton = document.createElement("button");
  openButton.className = "chat-history-open";
  openButton.type = "button";
  openButton.textContent = chat.title || "New chat";
  openButton.title = chat.title || "New chat";
  openButton.addEventListener("click", () => openChat(chat.id));

  const menuButton = document.createElement("button");
  menuButton.className = "chat-menu-button";
  menuButton.type = "button";
  menuButton.textContent = "⋯";
  menuButton.setAttribute("aria-label", `Options for ${chat.title || "New chat"}`);
  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    openMenu(menuButton, chatMenuItems(chat));
  });

  const deleteButton = document.createElement("button");
  deleteButton.className = "delete-chat-button";
  deleteButton.type = "button";
  deleteButton.setAttribute("aria-label", `Delete ${chat.title || "New chat"}`);
  const binIcon = document.createElement("img");
  binIcon.src = "./bin.svg";
  binIcon.alt = "";
  deleteButton.append(binIcon);
  deleteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    deleteChat(chat.id);
  });

  item.append(openButton, menuButton, deleteButton);
  return item;
}

function renderChatList() {
  const chatList = document.getElementById("chat-list");
  if (!chatList) return;
  chatList.replaceChildren();
  const sorted = [...chats].sort((a, b) => b.timestamp - a.timestamp);

  for (const folder of folders) {
    const inFolder = sorted.filter((c) => c.folder === folder);
    const closed = closedFolders.has(folder);
    const group = document.createElement("div");
    group.className = "chat-folder";

    const header = document.createElement("div");
    header.className = "chat-folder-header";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "chat-folder-toggle";
    toggle.textContent = `${closed ? "▸" : "▾"} 📁 ${folder} (${inFolder.length})`;
    toggle.addEventListener("click", () => {
      if (closedFolders.has(folder)) closedFolders.delete(folder);
      else closedFolders.add(folder);
      renderChatList();
    });
    const folderMenu = document.createElement("button");
    folderMenu.type = "button";
    folderMenu.className = "chat-menu-button";
    folderMenu.textContent = "⋯";
    folderMenu.setAttribute("aria-label", `Options for folder ${folder}`);
    folderMenu.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenu(folderMenu, [
        { label: "Rename folder", run: () => renameFolder(folder) },
        { label: "Delete folder (keeps chats)", danger: true, run: () => deleteFolder(folder) }
      ]);
    });
    header.append(toggle, folderMenu);
    group.append(header);

    if (!closed) {
      const inner = document.createElement("div");
      inner.className = "chat-folder-chats";
      inFolder.forEach((chat) => inner.append(makeChatItem(chat)));
      group.append(inner);
    }
    chatList.append(group);
  }

  sorted.filter((c) => !folders.includes(c.folder)).forEach((chat) => chatList.append(makeChatItem(chat)));
}

function resetComposerDraft() {
  const messageInput = document.getElementById("message-input");
  if (messageInput) {
    messageInput.value = "";
    messageInput.style.height = "auto";
  }
  setSelectedImage("");
}

function activateChat(chat) {
  activeChatId = chat.id;
  messages = chat.messages;
  resetComposerDraft();
  setSelectedMode(MODES.includes(chat.mode) ? chat.mode : "chat");
  renderConversation(messages);
  const nextTier = Object.hasOwn(MODEL_TIERS, chat.model) && canUseTier(chat.model) ? chat.model : "lite";
  if (nextTier !== getSelectedTierKey()) switchModel(nextTier);
  else updateTierButtons(nextTier);
}

function openChat(chatId) {
  if (isGenerating) return;
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) return;
  activateChat(chat);
  saveChats();
  document.getElementById("chat-sidebar")?.classList.remove("open");
  document.getElementById("sidebar-toggle")?.setAttribute("aria-expanded", "false");
}

function startNewChat() {
  if (isGenerating) return;
  const chat = createChatRecord();
  chats.push(chat);
  activeChatId = chat.id;
  messages = chat.messages;
  resetComposerDraft();
  renderConversation(messages);
  saveChats();
}

function deleteChat(chatId) {
  if (isGenerating) return;
  chats = chats.filter((c) => c.id !== chatId);
  if (chats.length === 0) chats.push(createChatRecord());
  if (chatId === activeChatId) {
    const nextChat = [...chats].sort((a, b) => b.timestamp - a.timestamp)[0];
    activateChat(nextChat);
  }
  saveChats();
}

function appendMessage(role, text = "", imageDataUrl = "") {
  const conversation = document.getElementById("conversation");
  const welcomeMessage = document.getElementById("welcome-message");
  const row = document.createElement("article");
  row.className = `message-row ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = role === "user" ? "Y" : ">";

  const body = document.createElement("div");
  body.className = "message-body";
  if (imageDataUrl) {
    const image = document.createElement("img");
    image.className = "message-image";
    image.src = imageDataUrl;
    image.alt = "User attached image";
    body.append(image);
  }
  if (text) {
    const textNode = document.createElement("span");
    textNode.textContent = text;
    body.append(textNode);
  }

  row.append(avatar, body);
  conversation.append(row);
  welcomeMessage.hidden = true;
  conversation.scrollTop = conversation.scrollHeight;
  return { row, body };
}

function renderCodeResponse(body, text) {
  body.textContent = "";
  const fencePattern = /```([^\n]*)\n([\s\S]*?)(```|$)/g;
  let cursor = 0;
  let hasFence = false;
  let match;
  while ((match = fencePattern.exec(text)) !== null) {
    hasFence = true;
    if (match.index > cursor) body.append(document.createTextNode(text.slice(cursor, match.index)));
    const language = match[1].trim() || inferCodeLanguage(match[2]);
    appendCodeBlock(body, match[2], language);
    cursor = match.index + match[0].length;
    if (match[0].length === 0) break;
  }
  if (cursor < text.length) body.append(document.createTextNode(text.slice(cursor)));
  if (!hasFence && text.trim()) {
    body.replaceChildren();
    appendCodeBlock(body, text, inferCodeLanguage(text));
  }
}

function inferCodeLanguage(source) {
  if (/^\s*(def|class)\s+\w+|^\s*(import|from)\s+[\w.]+/m.test(source)) return "python";
  if (/^\s*(const|let|var|function|export)\b|=>/.test(source)) return "javascript";
  if (/<\/?[a-z][\s\S]*>/i.test(source)) return "html";
  return "";
}

function appendCodeBlock(body, source, language) {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block";
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-code-button";
  copyButton.textContent = "Copy";
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(source);
      copyButton.textContent = "Copied";
      setTimeout(() => { copyButton.textContent = "Copy"; }, 1200);
    } catch (error) {
      console.error("Could not copy code:", error);
    }
  });
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = source;
  if (language && window.hljs?.getLanguage(language)) code.className = `language-${language}`;
  window.hljs?.highlightElement(code);
  pre.append(code);
  wrapper.append(copyButton, pre);
  body.append(wrapper);
}

function renderMathResponse(body, text) {
  body.replaceChildren();
  const formatted = text.replace(/(\d)\s*\*\s*(?=\d)/g, "$1 × ").replace(/\*\*/g, "");
  const lines = formatted.split("\n");
  let finalLineIndex = -1;
  lines.forEach((line, i) => { if (line.trim()) finalLineIndex = i; });
  lines.forEach((line, i) => {
    if (i === finalLineIndex && line.trim()) {
      const strong = document.createElement("strong");
      strong.className = "math-final-answer";
      strong.textContent = line;
      body.append(strong);
    } else {
      body.append(document.createTextNode(line));
    }
    if (i < lines.length - 1) body.append(document.createElement("br"));
  });
}

function showTypingIndicator(body) {
  const indicator = document.createElement("div");
  indicator.className = "typing-indicator";
  indicator.setAttribute("aria-label", "Codr is thinking");
  for (let i = 0; i < 3; i += 1) indicator.append(document.createElement("span"));
  body.append(indicator);
  return indicator;
}

/* ---------- images ---------- */

function setSelectedImage(dataUrl) {
  selectedImageDataUrl = dataUrl;
  const preview = document.getElementById("image-preview");
  const thumbnail = document.getElementById("image-preview-thumbnail");
  const fileInput = document.getElementById("image-input");
  if (!preview) return;
  if (dataUrl) {
    thumbnail.src = dataUrl;
    preview.hidden = false;
  } else {
    thumbnail.removeAttribute("src");
    preview.hidden = true;
    if (fileInput) fileInput.value = "";
  }
}

function readImageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result !== "string") reject(new Error("The selected image could not be read."));
      else resolve(reader.result);
    }, { once: true });
    reader.addEventListener("error", () => reject(reader.error || new Error("The selected image could not be read.")), { once: true });
    reader.readAsDataURL(file);
  });
}

/* ---------- model loading ---------- */

function createLoaderOptions(device, dtype) {
  return {
    device,
    dtype,
    progress_callback: (info) => {
      if (info.status === "progress") updateProgress(info);
    }
  };
}

async function loadModel(device, dtype, modelId = getSelectedTier().modelId) {
  await callWorker(
    { type: "load", modelId, device, dtype },
    { onProgress: (info) => updateProgress(info) }
  );
  return { ready: true, modelId }; // the real model lives inside the worker
}

async function loadModelWithFallback(modelId, loadingStatus) {
  if (navigator.gpu) {
    try {
      return await loadModel("webgpu", "q4f16", modelId);
    } catch (error) {
      console.warn("WebGPU load failed; trying WASM:", error);
    }
  }
  const runtimeBadge = document.getElementById("runtime-badge");
  if (runtimeBadge) {
    runtimeBadge.textContent = "WASM fallback · slower";
    runtimeBadge.hidden = false;
  }
  if (loadingStatus) loadingStatus.textContent = "WebGPU unavailable. Switching to WASM…";
  return loadModel("wasm", "q4", modelId);
}

async function disposeGenerator(old) {
  try {
    await old?.dispose?.();
  } catch (error) {
    console.warn("Could not free the previous model:", error);
  }
}

async function initializeChatPage() {
  if (!account) {
    window.location.replace("./account.html?create=1");
    return;
  }
  loadChats();
  const activeChat = chats.find((c) => c.id === activeChatId);
  const requested = activeChat?.model;
  const initialTier = Object.hasOwn(MODEL_TIERS, requested) && canUseTier(requested) ? requested : "lite";
  try {
    localStorage.setItem(MODEL_KEY, initialTier);
  } catch (error) {
    console.error("Could not restore the chat model:", error);
  }
  setSelectedMode(MODES.includes(activeChat?.mode) ? activeChat.mode : "chat");
  updateTierButtons();
  saveChats();
  renderConversation(messages);

  const loadingStatus = document.getElementById("loading-status");
  try {
    generator = await loadModelWithFallback(getSelectedTier().modelId, loadingStatus);
    setModelStatus("Ready", "ready");
    loadingStatus.textContent = "Model ready";
    document.getElementById("progress-fill").style.width = "100%";
    document.getElementById("progress-bar").setAttribute("aria-valuenow", "100");
    document.getElementById("loading-screen").hidden = true;
    updateComposerState(true);
  } catch (error) {
    console.error("Model initialization failed:", error);
    setModelStatus("Unavailable", "error");
    document.getElementById("loading-screen").hidden = true;
    showNotice(`Codr couldn't load the local model: ${error.message || error}`);
    document.getElementById("clear-chat").disabled = false;
  }
}

async function switchModel(tierKey) {
  if (!canUseTier(tierKey)) {
    showNotice("Upgrade to Pro to use this model.");
    document.getElementById("upgrade-modal")?.showModal();
    return;
  }
  if (tierKey === getSelectedTierKey() || isGenerating) return;

  const tier = MODEL_TIERS[tierKey];
  const previousGenerator = generator;
  const previousTierKey = getSelectedTierKey();
  const loadingScreen = document.getElementById("loading-screen");
  const loadingStatus = document.getElementById("loading-status");
  const progressFill = document.getElementById("progress-fill");
  const progressBar = document.getElementById("progress-bar");

  try {
    localStorage.setItem(MODEL_KEY, tierKey);
  } catch (error) {
    console.error("Could not save the selected model:", error);
  }
  updateTierButtons(tierKey);
  saveChats();

  loadingScreen.hidden = false;
  loadingStatus.textContent = `Loading ${tier.label} model… 0%`;
  progressFill.style.width = "0%";
  progressBar.setAttribute("aria-valuenow", "0");
  setModelStatus(`Loading ${tier.label}`, "loading");
  isGenerating = true;
  updateComposerState();

  try {
    const next = await loadModelWithFallback(tier.modelId, loadingStatus);
    generator = next;
    if (previousGenerator && previousGenerator !== next) await disposeGenerator(previousGenerator);
    setModelStatus(`${tier.label} Ready`, "ready");
    progressFill.style.width = "100%";
    progressBar.setAttribute("aria-valuenow", "100");
  } catch (error) {
    console.error("Model switch failed:", error);
    generator = previousGenerator;
    updateTierButtons(previousTierKey);
    try {
      localStorage.setItem(MODEL_KEY, previousTierKey);
    } catch (storageError) {
      console.error("Could not restore the model selection:", storageError);
    }
    saveChats();
    showNotice(`Codr couldn't load ${tier.label}: ${error.message || error}`);
    setModelStatus(`${MODEL_TIERS[previousTierKey].label} Ready`, "ready");
  } finally {
    loadingScreen.hidden = true;
    isGenerating = false;
    updateComposerState(true);
  }
}

/* ---------- account actions ---------- */

function handleAccountCreate(event) {
  event.preventDefault();
  const requestedUsername = usernameInput.value.trim();
  const requestedDisplayName = displayNameInput.value.trim();
  accountError.textContent = "";
  accountError.hidden = true;
  if (!requestedUsername || !requestedDisplayName) {
    accountError.textContent = "Enter both a username and display name.";
    accountError.hidden = false;
    return;
  }
  const ownerMatch = requestedUsername.toLocaleLowerCase() === SEEDED_OWNER.username.toLocaleLowerCase();
  const newAccount = {
    username: ownerMatch ? SEEDED_OWNER.username : requestedUsername,
    displayName: requestedDisplayName,
    role: ownerMatch ? SEEDED_OWNER.role : "user",
    tokens: ownerMatch ? SEEDED_OWNER.tokens : FREE_TOKEN_LIMIT
  };
  try {
    localStorage.setItem(PLAN_KEY, "free");
    if (!saveAccount(newAccount)) {
      accountError.textContent = notice?.textContent || "Codr couldn't save your profile.";
      accountError.hidden = false;
      hideNotice();
      return;
    }
  } catch (error) {
    console.error("Could not create the account:", error);
    accountError.textContent = "Codr couldn't save your profile in this browser.";
    accountError.hidden = false;
    return;
  }
  plan = "free";
  account = newAccount;
  updateAccountDisplay();
  hideNotice();
  window.location.href = "./index.html";
}

function subscribeToPro() {
  if (!account) return false;
  const previousAccount = account;
  const previousPlan = plan;
  const nextAccount = { ...account, tokens: isOwner() ? SEEDED_OWNER.tokens : PRO_TOKEN_LIMIT };

  try {
    if (!saveAccount(nextAccount)) throw new Error("Your Pro plan couldn't be saved.");
    localStorage.setItem(PLAN_KEY, "pro");
  } catch (error) {
    console.error("Could not activate the demo Pro plan:", error);
    account = previousAccount;
    plan = previousPlan;
    try {
      localStorage.setItem(PLAN_KEY, previousPlan);
      saveAccount(previousAccount);
    } catch (rollbackError) {
      console.error("Could not restore the previous plan:", rollbackError);
    }
    setUpgradeError("Codr couldn't save your Pro plan. Check your browser's storage settings.");
    return false;
  }

  account = nextAccount;
  plan = "pro";
  updateAccountDisplay();
  updateComposerState();
  hideNotice();
  setUpgradeError("");
  return true;
}

function initializeAccountPage() {
  accountForm.addEventListener("submit", handleAccountCreate);
  subscribeButton.addEventListener("click", subscribeToPro);
  deleteAccountButton.addEventListener("click", deleteLocalAccount);
  updateAccountDisplay();
  if (!account) usernameInput.focus();
  if (account && window.location.hash === "#plans") {
    document.getElementById("plans").scrollIntoView();
  }
}

function deleteLocalAccount() {
  if (!account) return;
  const confirmed = window.confirm(
    "Delete your local Codr profile and plan? You can create a new account afterward. Saved chat history will be kept."
  );
  if (!confirmed) return;
  try {
    localStorage.removeItem(ACCOUNT_KEY);
    localStorage.removeItem(PLAN_KEY);
  } catch (error) {
    console.error("Could not delete the local account:", error);
    showNotice("Codr couldn't delete your saved account from this browser.");
    return;
  }
  account = null;
  plan = "free";
  usernameInput.value = "";
  displayNameInput.value = "";
  accountError.textContent = "";
  accountError.hidden = true;
  setUpgradeError("");
  updateAccountDisplay();
  hideNotice();
  usernameInput.focus();
}

/* ---------- sending a message ---------- */

async function sendMessage({ messageInput }) {
  const text = messageInput.value.trim();
  if ((!text && !selectedImageDataUrl) || !generator || !account || isGenerating) return;
  if (!canUseTier(getSelectedTierKey())) {
    showNotice("Upgrade to Pro to use this model.");
    document.getElementById("upgrade-modal")?.showModal();
    return;
  }
  hideNotice();

  const mode = getSelectedMode();
  const userMessage = {
    role: "user",
    content: text || "I attached an image.",
    ...(selectedImageDataUrl ? { image: selectedImageDataUrl } : {})
  };
  const messageCost = estimateTokens(userMessage.content) * getSelectedTier().cost;
  if (!isOwner() && account.tokens < messageCost) {
    showNotice("Not enough tokens for that message. Upgrade to Pro for more.");
    return;
  }

  messages.push(userMessage);
  saveChats();
  isGenerating = true;
  deductTokens(messageCost);
  appendMessage("user", userMessage.content, userMessage.image);
  messageInput.value = "";
  setSelectedImage("");
  messageInput.style.height = "auto";
  updateComposerState();
  setModelStatus("Thinking", "thinking");

  const conversation = document.getElementById("conversation");
  const { body } = appendMessage("assistant");
  const typingIndicator = showTypingIndicator(body);
  let streamedText = "";
  let firstChunk = true;

  const onChunk = (chunk) => {
    if (!chunk) return;
    if (firstChunk) {
      typingIndicator.remove();
      firstChunk = false;
    }
    streamedText += chunk;
    body.textContent = streamedText; // live preview; formatted version replaces it at the end
    conversation.scrollTop = conversation.scrollHeight;
  };

  const finish = (rawReply) => {
    const reply = cleanReply(String(rawReply ?? ""), mode);
    typingIndicator.remove();
    if (!reply) {
      body.closest(".message-row")?.remove();
      return;
    }
    renderReply(body, reply, mode);
    messages.push({ role: "assistant", content: reply, mode });
    saveChats();
  };

  try {
    // TODO: add vision support when switching to a multimodal model
    const modelMessages = messages.slice(-6).map(({ role, content, image, hadImage }) => ({
      role,
      content: image || hadImage
        ? `${content}\n[An image is attached, but this text-only model cannot view it. Ask the user to describe it if necessary.]`
        : content
    }));
    const finalText = await generateInWorker(
      [{ role: "system", content: getModeSystemPrompt(mode) }, ...modelMessages],
      getGenerationOptions(mode),
      onChunk
    );
    finish(finalText || streamedText);
  } catch (error) {
    console.error("Text generation failed:", error);
    if (streamedText) finish(streamedText);
    else {
      typingIndicator.remove();
      body.closest(".message-row")?.remove();
    }
    showNotice(`Codr couldn't finish generating a response: ${error.message || error}`);
  } finally {
    isGenerating = false;
    updateComposerState(true);
    setModelStatus(`${getSelectedTier().label} Ready`, "ready");
  }
}

/* ---------- events ---------- */

function initializeChatEvents() {
  const composer = document.getElementById("composer");
  const messageInput = document.getElementById("message-input");
  const attachButton = document.getElementById("attach-button");
  const imageInput = document.getElementById("image-input");
  const removeImageButton = document.getElementById("remove-image");
  const clearButton = document.getElementById("clear-chat");
  const upgradeModal = document.getElementById("upgrade-modal");
  const upgradeClose = document.getElementById("upgrade-close");
  const modalSubscribeButton = document.getElementById("modal-subscribe-button");
  const upgradeButton = document.querySelector(".upgrade-button");
  const sidebar = document.getElementById("chat-sidebar");
  const sidebarToggle = document.getElementById("sidebar-toggle");
  const newChatButton = document.getElementById("new-chat");

  if (upgradeButton && upgradeModal) {
    upgradeButton.addEventListener("click", (event) => {
      event.preventDefault();
      upgradeModal.showModal();
    });
  }
  upgradeClose?.addEventListener("click", () => upgradeModal.close());
  upgradeModal?.addEventListener("click", (event) => {
    if (event.target === upgradeModal) upgradeModal.close();
  });
  modalSubscribeButton?.addEventListener("click", () => {
    if (subscribeToPro()) upgradeModal.close();
  });

  updateTierButtons();
  document.querySelectorAll(".tier-button").forEach((button) => {
    button.addEventListener("click", () => switchModel(button.dataset.tier));
  });

  document.querySelectorAll(".mode-button").forEach((button) => {
    button.addEventListener("click", () => {
      setSelectedMode(button.dataset.mode); // only affects new replies; old ones keep their own mode
      saveChats();
    });
  });
  setSelectedMode(getSelectedMode());

  newChatButton?.addEventListener("click", () => {
    startNewChat();
    sidebar?.classList.remove("open");
    sidebarToggle?.setAttribute("aria-expanded", "false");
  });
  sidebarToggle?.addEventListener("click", () => {
    const expanded = sidebarToggle.getAttribute("aria-expanded") !== "true";
    sidebarToggle.setAttribute("aria-expanded", String(expanded));
    sidebar?.classList.toggle("open", expanded);
  });

  attachButton?.addEventListener("click", () => imageInput.click());
  imageInput?.addEventListener("change", async () => {
    const file = imageInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showNotice("Choose a valid image file.");
      imageInput.value = "";
      return;
    }
    try {
      hideNotice();
      setSelectedImage(await readImageAsDataUrl(file));
    } catch (error) {
      console.error("Could not load the selected image:", error);
      showNotice("Codr couldn't load that image. Please try another file.");
    }
  });
  removeImageButton?.addEventListener("click", () => setSelectedImage(""));

  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage({ messageInput });
  });

  messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      composer.requestSubmit();
    }
  });
  messageInput.addEventListener("input", () => {
    messageInput.style.height = "auto";
    messageInput.style.height = `${Math.min(messageInput.scrollHeight, 150)}px`;
  });

  clearButton.addEventListener("click", () => {
    if (isGenerating) return;
    hideNotice();
    messages = [];
    saveChats();
    renderConversation(messages);
    messageInput.focus();
  });
}

/* ---------- boot ---------- */

if (page === "account") {
  initializeAccountPage();
} else {
  updateAccountDisplay();
  if (!account) {
    window.location.replace("./account.html?create=1");
  } else {
    initializeChatEvents();
    updateComposerState();
    initializeChatPage();
  }
}