import { pipeline, TextStreamer } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";

const MODEL_ID = "HuggingFaceTB/SmolLM2-135M-Instruct";
const ACCOUNT_KEY = "codr_account";
const PLAN_KEY = "codr_plan";
const CONVERSATION_KEY = "codr.conversation.v1";
const FREE_TOKEN_LIMIT = 1000;
const PRO_TOKEN_LIMIT = 3000;
const SEEDED_OWNER = Object.freeze({ username: "Bluerob369", role: "owner", tokens: Infinity });

const loadingScreen = document.getElementById("loading-screen");
const loadingStatus = document.getElementById("loading-status");
const progressBar = document.getElementById("progress-bar");
const progressFill = document.getElementById("progress-fill");
const modelStatus = document.getElementById("model-status");
const statusLabel = modelStatus.querySelector(".status-label");
const runtimeBadge = document.getElementById("runtime-badge");
const notice = document.getElementById("notice");
const conversation = document.getElementById("conversation");
const welcomeMessage = document.getElementById("welcome-message");
const composer = document.getElementById("composer");
const messageInput = document.getElementById("message-input");
const sendButton = document.getElementById("send-button");
const clearButton = document.getElementById("clear-chat");
const accountControls = document.getElementById("account-controls");
const accountName = document.getElementById("account-name");
const accountUsername = document.getElementById("account-username");
const proBadge = document.getElementById("pro-badge");
const tokenBalance = document.getElementById("token-balance");
const upgradeButton = document.getElementById("upgrade-button");
const quotaMessage = document.getElementById("quota-message");
const quotaUpgradeButton = document.getElementById("quota-upgrade");
const accountModal = document.getElementById("account-modal");
const accountForm = document.getElementById("account-form");
const usernameInput = document.getElementById("username-input");
const displayNameInput = document.getElementById("display-name-input");
const accountError = document.getElementById("account-error");
const upgradeModal = document.getElementById("upgrade-modal");
const closeUpgradeButton = document.getElementById("close-upgrade");
const subscribeButton = document.getElementById("subscribe-button");
const upgradeError = document.getElementById("upgrade-error");

let generator;
let isGenerating = false;
let plan = loadPlan();
let account = loadAccount();
let messages = loadConversation();

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function hideNotice() {
  notice.textContent = "";
  notice.hidden = true;
}

function loadPlan() {
  try {
    return localStorage.getItem(PLAN_KEY) === "pro" ? "pro" : "free";
  } catch (error) {
    console.error("Could not read the saved plan:", error);
    showNotice("Codr couldn't read your saved plan from this browser.");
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

    const isOwner = saved.role === SEEDED_OWNER.role
      || saved.username.toLocaleLowerCase() === SEEDED_OWNER.username.toLocaleLowerCase();
    if (isOwner) {
      return {
        username: SEEDED_OWNER.username,
        displayName: saved.displayName,
        role: SEEDED_OWNER.role,
        tokens: SEEDED_OWNER.tokens
      };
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
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(value, (_key, propertyValue) =>
      propertyValue === Infinity ? "Infinity" : propertyValue
    ));
    return true;
  } catch (error) {
    console.error("Could not save the account:", error);
    showNotice("Codr couldn't save your account or token balance. Check your browser's storage settings.");
    return false;
  }
}

function loadConversation() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONVERSATION_KEY) || "[]");
    if (!Array.isArray(saved)) throw new Error("Saved conversation is not a message list.");
    return saved.filter((message) =>
      message
      && (message.role === "user" || message.role === "assistant")
      && typeof message.content === "string"
    );
  } catch (error) {
    console.error("Could not restore the saved conversation:", error);
    showNotice("Codr couldn't restore the saved conversation from this browser.");
    return [];
  }
}

function saveConversation() {
  try {
    localStorage.setItem(CONVERSATION_KEY, JSON.stringify(messages));
  } catch (error) {
    console.error("Could not save the conversation:", error);
    showNotice("Codr couldn't save this conversation. Check your browser's storage settings.");
  }
}

function isOwner() {
  return account?.role === SEEDED_OWNER.role;
}

function tokenLimit() {
  return plan === "pro" ? PRO_TOKEN_LIMIT : FREE_TOKEN_LIMIT;
}

function updateAccountDisplay() {
  accountControls.hidden = !account;
  if (!account) return;

  accountName.textContent = account.displayName || account.username;
  accountUsername.textContent = `@${account.username}`;
  proBadge.hidden = plan !== "pro";
  tokenBalance.classList.remove("good", "warning", "critical");
  if (isOwner()) {
    tokenBalance.textContent = "Tokens: ∞";
    tokenBalance.classList.add("good");
  } else {
    const balance = Math.max(0, account.tokens);
    tokenBalance.textContent = `Tokens: ${new Intl.NumberFormat().format(balance)}/${new Intl.NumberFormat().format(tokenLimit())}`;
    tokenBalance.classList.add(balance > 100 ? "good" : balance >= 50 ? "warning" : "critical");
  }
}

function updateComposerState() {
  const canSend = Boolean(
    generator
    && account
    && (isOwner() || account.tokens > 0)
    && !isGenerating
  );
  messageInput.disabled = !canSend;
  sendButton.disabled = !canSend;
  clearButton.disabled = !generator || isGenerating;
  sendButton.classList.toggle("thinking", isGenerating);
  quotaMessage.hidden = !account || isOwner() || account.tokens > 0;
  if (canSend && !accountModal.open && !upgradeModal.open) messageInput.focus();
}

function updateProgress(info) {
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

function appendMessage(role, text = "") {
  const row = document.createElement("article");
  row.className = `message-row ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = role === "user" ? "Y" : ">";

  const body = document.createElement("div");
  body.className = "message-body";
  body.textContent = text;

  row.append(avatar, body);
  conversation.append(row);
  welcomeMessage.hidden = true;
  conversation.scrollTop = conversation.scrollHeight;
  return { row, body };
}

function renderConversation() {
  conversation.querySelectorAll(".message-row").forEach((message) => message.remove());
  welcomeMessage.hidden = messages.length > 0;
  for (const message of messages) appendMessage(message.role, message.content);
  conversation.scrollTop = conversation.scrollHeight;
}

function showTypingIndicator(body) {
  const indicator = document.createElement("div");
  indicator.className = "typing-indicator";
  indicator.setAttribute("aria-label", "Codr is thinking");
  for (let index = 0; index < 3; index += 1) {
    indicator.append(document.createElement("span"));
  }
  body.append(indicator);
  return indicator;
}

function createLoaderOptions(device, dtype) {
  return {
    device,
    dtype,
    progress_callback: (info) => {
      if (info.status === "progress") updateProgress(info);
    }
  };
}

async function loadModel(device, dtype) {
  return pipeline("text-generation", MODEL_ID, createLoaderOptions(device, dtype));
}

function estimateTokens(text) {
  const words = text.trim().match(/\S+/g);
  return words ? Math.ceil(words.length * 1.3) : 0;
}

function deductTokens(amount) {
  if (isOwner() || amount <= 0) return;
  account.tokens = Math.max(0, account.tokens - amount);
  saveAccount();
  updateAccountDisplay();
  updateComposerState();
}

function showAccountModal() {
  accountError.textContent = "";
  accountError.hidden = true;
  if (!accountModal.open) accountModal.showModal();
}

function handleAccountCreate(event) {
  event.preventDefault();
  const requestedUsername = usernameInput.value.trim();
  const requestedDisplayName = displayNameInput.value.trim();
  if (!requestedUsername || !requestedDisplayName) {
    accountError.textContent = "Enter both a username and display name.";
    accountError.hidden = false;
    return;
  }

  const ownerMatch = requestedUsername.toLocaleLowerCase() === SEEDED_OWNER.username.toLocaleLowerCase();
  account = {
    username: ownerMatch ? SEEDED_OWNER.username : requestedUsername,
    displayName: requestedDisplayName,
    role: ownerMatch ? SEEDED_OWNER.role : "user",
    tokens: ownerMatch ? SEEDED_OWNER.tokens : FREE_TOKEN_LIMIT
  };
  plan = "free";

  try {
    localStorage.setItem(PLAN_KEY, plan);
  } catch (error) {
    console.error("Could not save the initial plan:", error);
    accountError.textContent = "Codr couldn't save your profile in this browser.";
    accountError.hidden = false;
    account = null;
    return;
  }
  if (!saveAccount()) {
    account = null;
    accountError.textContent = notice.textContent;
    accountError.hidden = false;
    hideNotice();
    return;
  }

  updateAccountDisplay();
  updateComposerState();
  accountModal.close();
}

async function initialize() {
  renderConversation();

  try {
    if (navigator.gpu) {
      try {
        generator = await loadModel("webgpu", "q4f16");
      } catch (error) {
        console.warn("WebGPU model initialization failed; trying WASM instead:", error);
        runtimeBadge.textContent = "WASM fallback · slower";
        runtimeBadge.hidden = false;
        loadingStatus.textContent = "WebGPU unavailable. Switching to WASM…";
        generator = await loadModel("wasm", "q8");
      }
    } else {
      runtimeBadge.textContent = "WASM mode · slower";
      runtimeBadge.hidden = false;
      loadingStatus.textContent = "WebGPU isn't available. Loading the WASM model…";
      generator = await loadModel("wasm", "q8");
    }

    setModelStatus("Ready", "ready");
    loadingStatus.textContent = "Model ready";
    progressFill.style.width = "100%";
    progressBar.setAttribute("aria-valuenow", "100");
    loadingScreen.hidden = true;
    updateComposerState();
  } catch (error) {
    console.error("Model initialization failed:", error);
    setModelStatus("Unavailable", "error");
    loadingScreen.hidden = true;
    showNotice(`Codr couldn't load the local model: ${error.message || error}`);
    clearButton.disabled = false;
  }
}

accountForm.addEventListener("submit", handleAccountCreate);
accountModal.addEventListener("cancel", (event) => event.preventDefault());
function openUpgradeModal() {
  upgradeError.textContent = "";
  upgradeError.hidden = true;
  upgradeModal.showModal();
}
upgradeButton.addEventListener("click", openUpgradeModal);
quotaUpgradeButton.addEventListener("click", openUpgradeModal);
closeUpgradeButton.addEventListener("click", () => upgradeModal.close());

subscribeButton.addEventListener("click", () => {
  if (!account) return;
  const previousAccount = account;
  const previousPlan = plan;
  const nextAccount = {
    ...account,
    tokens: isOwner() ? SEEDED_OWNER.tokens : PRO_TOKEN_LIMIT
  };

  try {
    if (!saveAccount(nextAccount)) throw new Error("Your Pro plan couldn't be saved.");
    localStorage.setItem(PLAN_KEY, "pro");
    account = nextAccount;
    plan = "pro";
  } catch (error) {
    console.error("Could not activate the demo Pro plan:", error);
    account = previousAccount;
    plan = previousPlan;
    try {
      localStorage.setItem(PLAN_KEY, previousPlan);
      saveAccount(previousAccount);
    } catch (rollbackError) {
      console.error("Could not restore the previous plan after activation failed:", rollbackError);
    }
    updateAccountDisplay();
    updateComposerState();
    upgradeError.textContent = "Codr couldn't save your Pro plan. Check your browser's storage settings.";
    upgradeError.hidden = false;
    return;
  }

  updateAccountDisplay();
  updateComposerState();
  hideNotice();
  upgradeModal.close();
});

composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();
  if (!text || !generator || !account || isGenerating || (!isOwner() && account.tokens <= 0)) return;

  hideNotice();
  messages.push({ role: "user", content: text });
  saveConversation();
  deductTokens(estimateTokens(text));
  appendMessage("user", text);
  messageInput.value = "";
  messageInput.style.height = "auto";
  isGenerating = true;
  updateComposerState();
  setModelStatus("Thinking", "thinking");

  const { body } = appendMessage("assistant");
  const typingIndicator = showTypingIndicator(body);
  let streamedText = "";
  let hasReceivedText = false;

  const streamer = new TextStreamer(generator.tokenizer, {
    skip_prompt: true,
    callback_function: (textChunk) => {
      if (!textChunk) return;
      if (!hasReceivedText) {
        typingIndicator.remove();
        hasReceivedText = true;
      }
      streamedText += textChunk;
      body.textContent = streamedText;
      conversation.scrollTop = conversation.scrollHeight;
    }
  });

  try {
    const result = await generator(messages, {
      max_new_tokens: 128,
      temperature: 0.7,
      streamer
    });
    const generated = result[0].generated_text;
    const reply = Array.isArray(generated)
      ? generated[generated.length - 1].content
      : generated;
    body.textContent = reply;
    messages.push({ role: "assistant", content: reply });
    saveConversation();
    deductTokens(estimateTokens(reply));
  } catch (error) {
    console.error("Text generation failed:", error);
    typingIndicator.remove();
    if (streamedText) {
      messages.push({ role: "assistant", content: streamedText });
      saveConversation();
      deductTokens(estimateTokens(streamedText));
    } else {
      body.closest(".message-row").remove();
    }
    showNotice(`Codr couldn't finish generating a response: ${error.message || error}`);
  } finally {
    isGenerating = false;
    updateComposerState();
    setModelStatus("Ready", "ready");
  }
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
  saveConversation();
  renderConversation();
  messageInput.focus();
});

if (account) {
  updateAccountDisplay();
} else {
  showAccountModal();
}
updateComposerState();
initialize();
