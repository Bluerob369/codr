const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
const ACCOUNT_KEY = "codr_account";
const PLAN_KEY = "codr_plan";
const CONVERSATION_KEY = "codr.conversation.v1";
const MODEL_KEY = "codr_model";
const MODE_KEY = "codr_mode";
const FREE_TOKEN_LIMIT = 1000;
const PRO_TOKEN_LIMIT = 3000;
const SEEDED_OWNER = Object.freeze({ username: "Bluerob369", role: "owner", tokens: Infinity });
const LEGACY_OWNER_USERNAME = "Bluerob366";
const MODEL_TIERS = Object.freeze({
  lite: Object.freeze({ label: "Lite", modelId: "HuggingFaceTB/SmolLM2-135M-Instruct", cost: 1 }),
  standard: Object.freeze({ label: "Standard", modelId: "HuggingFaceTB/SmolLM2-360M-Instruct", cost: 2 }),
  heavy: Object.freeze({ label: "Heavy", modelId: "Xenova/Llama-3.2-1B-Instruct", cost: 5 })
});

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
const upgradeError = document.getElementById("upgrade-error");

let plan = loadPlan();
let account = loadAccount();
let generator;
let TextStreamer;
let messages = [];
let isGenerating = false;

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

function serializeAccount(value) {
  return JSON.stringify(value, (_key, propertyValue) =>
    propertyValue === Infinity ? "Infinity" : propertyValue
  );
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

    if (saved.username.toLocaleLowerCase() === LEGACY_OWNER_USERNAME.toLocaleLowerCase()) {
      const migratedAccount = {
        username: SEEDED_OWNER.username,
        displayName: saved.displayName,
        role: SEEDED_OWNER.role,
        tokens: SEEDED_OWNER.tokens
      };
      saveAccount(migratedAccount);
      return migratedAccount;
    }

    const isSeededOwner = saved.role === SEEDED_OWNER.role
      || saved.username.toLocaleLowerCase() === SEEDED_OWNER.username.toLocaleLowerCase();
    if (isSeededOwner) {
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
    localStorage.setItem(ACCOUNT_KEY, serializeAccount(value));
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

function getSelectedTierKey() {
  try {
    const saved = localStorage.getItem(MODEL_KEY);
    return Object.hasOwn(MODEL_TIERS, saved) ? saved : "lite";
  } catch (error) {
    console.error("Could not read the saved model:", error);
    return "lite";
  }
}

function getSelectedTier() {
  return MODEL_TIERS[getSelectedTierKey()];
}

function getSelectedMode() {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return ["chat", "maths", "code"].includes(mode) ? mode : "chat";
  } catch (error) {
    return "chat";
  }
}

function getModeSystemPrompt(mode = getSelectedMode()) {
  if (mode === "maths") {
    return "You are in Maths mode. Show clear step-by-step working, use LaTeX-style formatting for equations, and always show the final answer in bold.";
  }
  if (mode === "code") {
    return "You are in Code mode. Respond ONLY with code blocks. Do not include explanation unless the user explicitly asks for it.";
  }
  return "";
}

function canUseTier(tierKey) {
  if (isOwner()) return true;
  if (tierKey === "lite") return true;
  if (tierKey === "standard") return plan === "pro";
  return false;
}

function tokenLimit() {
  return plan === "pro" ? PRO_TOKEN_LIMIT : FREE_TOKEN_LIMIT;
}

function currentBalanceLabel() {
  if (isOwner()) return "Tokens: ∞";
  return `Tokens: ${new Intl.NumberFormat().format(account.tokens)}/${new Intl.NumberFormat().format(tokenLimit())}`;
}

function updateBalanceStyles(element) {
  if (!element) return;
  element.classList.remove("good", "warning", "critical");
  if (isOwner()) {
    element.classList.add("good");
  } else {
    element.classList.add(account.tokens > 100 ? "good" : account.tokens >= 50 ? "warning" : "critical");
  }
}

function updateAccountDisplay() {
  if (accountControls) accountControls.hidden = !account;
  if (account && accountName && accountUsername && tokenBalance) {
    accountName.textContent = account.displayName || account.username;
    accountUsername.textContent = `@${account.username}`;
    tokenBalance.textContent = currentBalanceLabel();
    tokenBalance.classList.remove("good", "warning", "critical");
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
  accountPageBalance.textContent = isOwner()
    ? "∞ tokens"
    : `${new Intl.NumberFormat().format(account.tokens)} / ${new Intl.NumberFormat().format(tokenLimit())}`;
  accountPagePlan.textContent = isOwner()
    ? "Owner · unlimited tokens"
    : `${plan === "pro" ? "Pro" : "Free"} plan · ${new Intl.NumberFormat().format(tokenLimit())} tokens/month`;
  accountPagePro.hidden = plan !== "pro";
  freeCurrentBadge.hidden = plan !== "free";
  proCurrentBadge.hidden = plan !== "pro";
  updateBalanceStyles(accountPageBalance);
  subscribeButton.disabled = false;
}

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

function updateComposerState() {
  const composer = document.getElementById("composer");
  if (!composer) return;
  const messageInput = document.getElementById("message-input");
  const sendButton = document.getElementById("send-button");
  const clearButton = document.getElementById("clear-chat");
  const quotaMessage = document.getElementById("quota-message");
  const tierKey = getSelectedTierKey();
  const canSend = Boolean(
    generator
    && account
    && canUseTier(tierKey)
    && (isOwner() || account.tokens >= getSelectedTier().cost)
    && !isGenerating
  );
  messageInput.disabled = !canSend;
  sendButton.disabled = !canSend;
  clearButton.disabled = !generator || isGenerating;
  sendButton.classList.toggle("thinking", isGenerating);
  quotaMessage.hidden = !account || isOwner() || account.tokens > 0;
  if (canSend) messageInput.focus();
}

function renderConversation(messages) {
  const conversation = document.getElementById("conversation");
  const welcomeMessage = document.getElementById("welcome-message");
  conversation.querySelectorAll(".message-row").forEach((message) => message.remove());
  welcomeMessage.hidden = messages.length > 0;
  for (const message of messages) appendMessage(message.role, message.content);
  conversation.scrollTop = conversation.scrollHeight;
}

function appendMessage(role, text = "") {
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
  body.textContent = text;

  row.append(avatar, body);
  conversation.append(row);
  welcomeMessage.hidden = true;
  conversation.scrollTop = conversation.scrollHeight;
  return { row, body };
}

function renderCodeResponse(body, text) {
  body.textContent = "";
  const fencePattern = /```([^\n]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  let match;
  while ((match = fencePattern.exec(text)) !== null) {
    if (match.index > cursor) body.append(document.createTextNode(text.slice(cursor, match.index)));
    const language = match[1].trim();
    const wrapper = document.createElement("div");
    wrapper.className = "code-block";
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "copy-code-button";
    copyButton.textContent = "Copy";
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(match[2]);
        copyButton.textContent = "Copied";
        setTimeout(() => { copyButton.textContent = "Copy"; }, 1200);
      } catch (error) {
        console.error("Could not copy code:", error);
      }
    });
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = match[2];
    if (language && window.hljs?.getLanguage(language)) code.className = `language-${language}`;
    window.hljs?.highlightElement(code);
    pre.append(code);
    wrapper.append(copyButton, pre);
    body.append(wrapper);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) body.append(document.createTextNode(text.slice(cursor)));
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

async function loadModel(device, dtype, modelId = getSelectedTier().modelId) {
  const transformers = await import(TRANSFORMERS_URL);
  TextStreamer = transformers.TextStreamer;
  return transformers.pipeline("text-generation", modelId, createLoaderOptions(device, dtype));
}

async function initializeChatPage() {
  if (!account) {
    window.location.replace("./account.html?create=1");
    return;
  }

  const modelSelect = document.getElementById("model-select");
  if (modelSelect) modelSelect.value = getSelectedTierKey();
  messages = loadConversation();
  renderConversation(messages);

  try {
    const runtimeBadge = document.getElementById("runtime-badge");
    const loadingStatus = document.getElementById("loading-status");
    let webgpuError;
    if (navigator.gpu) {
      try {
        generator = await loadModel("webgpu", "q4f16");
      } catch (error) {
        webgpuError = error;
      }
    } else {
      webgpuError = new Error("WebGPU is not available in this browser.");
    }

    if (!generator) {
      console.warn("WebGPU model initialization failed; trying WASM instead:", webgpuError);
      runtimeBadge.textContent = "WASM fallback · slower";
      runtimeBadge.hidden = false;
      loadingStatus.textContent = "WebGPU unavailable. Switching to WASM…";
      generator = await loadModel("wasm", "q4");
    }

    setModelStatus("Ready", "ready");
    loadingStatus.textContent = "Model ready";
    document.getElementById("progress-fill").style.width = "100%";
    document.getElementById("progress-bar").setAttribute("aria-valuenow", "100");
    document.getElementById("loading-screen").hidden = true;
    updateComposerState();
  } catch (error) {
    console.error("Model initialization failed:", error);
    setModelStatus("Unavailable", "error");
    document.getElementById("loading-screen").hidden = true;
    showNotice(`Codr couldn't load the local model: ${error.message || error}`);
    document.getElementById("clear-chat").disabled = false;
  }
}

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
      accountError.textContent = notice.textContent;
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
    upgradeError.textContent = "Codr couldn't save your Pro plan. Check your browser's storage settings.";
    upgradeError.hidden = false;
    return;
  }

  account = nextAccount;
  plan = "pro";
  updateAccountDisplay();
  hideNotice();
  upgradeError.hidden = true;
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
  upgradeError.textContent = "";
  upgradeError.hidden = true;
  updateAccountDisplay();
  hideNotice();
  usernameInput.focus();
}

async function switchModel(tierKey, modelSelect) {
  if (!canUseTier(tierKey)) {
    modelSelect.value = getSelectedTierKey();
    showNotice("Upgrade to Pro");
    const upgradeModal = document.getElementById("upgrade-modal");
    if (upgradeModal) upgradeModal.showModal();
    return;
  }

  const tier = MODEL_TIERS[tierKey];
  const previousGenerator = generator;
  const loadingScreen = document.getElementById("loading-screen");
  const loadingStatus = document.getElementById("loading-status");
  const progressFill = document.getElementById("progress-fill");
  const progressBar = document.getElementById("progress-bar");
  const previousTierKey = getSelectedTierKey();

  try {
    localStorage.setItem(MODEL_KEY, tierKey);
  } catch (error) {
    console.error("Could not save the selected model:", error);
  }

  loadingScreen.hidden = false;
  loadingStatus.textContent = `Loading ${tier.label} model… 0%`;
  progressFill.style.width = "0%";
  progressBar.setAttribute("aria-valuenow", "0");
  setModelStatus(`Loading ${tier.label}`, "loading");
  isGenerating = true;
  updateComposerState();

  try {
    let nextGenerator;
    if (navigator.gpu) {
      try {
        nextGenerator = await loadModel("webgpu", "q4f16", tier.modelId);
      } catch (error) {
        console.warn("WebGPU model switch failed; trying WASM:", error);
      }
    }
    if (!nextGenerator) nextGenerator = await loadModel("wasm", "q4", tier.modelId);
    generator = nextGenerator;
    setModelStatus(`${tier.label} Ready`, "ready");
    loadingStatus.textContent = `${tier.label} model ready`;
    progressFill.style.width = "100%";
    progressBar.setAttribute("aria-valuenow", "100");
  } catch (error) {
    console.error("Model switch failed:", error);
    generator = previousGenerator;
    modelSelect.value = previousTierKey;
    try {
      localStorage.setItem(MODEL_KEY, previousTierKey);
    } catch (storageError) {
      console.error("Could not restore the model selection:", storageError);
    }
    showNotice(`Codr couldn't load ${tier.label}: ${error.message || error}`);
    setModelStatus("Unavailable", "error");
  } finally {
    loadingScreen.hidden = true;
    isGenerating = false;
    updateComposerState();
  }
}

function initializeChatEvents() {
  const composer = document.getElementById("composer");
  const messageInput = document.getElementById("message-input");
  const sendButton = document.getElementById("send-button");
  const clearButton = document.getElementById("clear-chat");
  const conversation = document.getElementById("conversation");
  const upgradeModal = document.getElementById("upgrade-modal");
  const upgradeClose = document.getElementById("upgrade-close");
  const modalSubscribeButton = document.getElementById("modal-subscribe-button");
  const upgradeButton = document.querySelector(".upgrade-button");
  const modelSelect = document.getElementById("model-select");
  const modeButtons = Array.from(document.querySelectorAll(".mode-button"));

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
    subscribeToPro();
    upgradeModal.close();
  });
  if (modelSelect) {
    modelSelect.value = getSelectedTierKey();
    modelSelect.addEventListener("change", () => switchModel(modelSelect.value, modelSelect));
  }
  const initialMode = getSelectedMode();
  modeButtons.forEach((button) => {
    const active = button.dataset.mode === initialMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.addEventListener("click", () => {
      const nextMode = button.dataset.mode;
      try {
        localStorage.setItem(MODE_KEY, nextMode);
      } catch (error) {
        console.error("Could not save the response mode:", error);
      }
      modeButtons.forEach((item) => {
        const selected = item === button;
        item.classList.toggle("active", selected);
        item.setAttribute("aria-pressed", String(selected));
      });
    });
  });

  composer.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = messageInput.value.trim();
    if (!text || !generator || !account || isGenerating) return;
    const tierKey = getSelectedTierKey();
    if (!canUseTier(tierKey)) {
      showNotice("Upgrade to Pro");
      document.getElementById("upgrade-modal")?.showModal();
      return;
    }
    const messageCost = estimateTokens(text) * getSelectedTier().cost;
    if (!isOwner() && account.tokens < messageCost) return;

    hideNotice();
    messages.push({ role: "user", content: text });
    saveConversation();
    isGenerating = true;
    deductTokens(messageCost);
    appendMessage("user", text);
    messageInput.value = "";
    messageInput.style.height = "auto";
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
      const modePrompt = getModeSystemPrompt();
      const generationMessages = modePrompt
        ? [{ role: "system", content: modePrompt }, ...messages]
        : messages;
      const result = await generator(generationMessages, {
        max_new_tokens: 128,
        temperature: 0.7,
        streamer
      });
      const generated = result[0].generated_text;
      const reply = Array.isArray(generated)
        ? generated[generated.length - 1].content
        : generated;
      if (getSelectedMode() === "code") renderCodeResponse(body, reply);
      else body.textContent = reply;
      messages.push({ role: "assistant", content: reply });
      saveConversation();
    } catch (error) {
      console.error("Text generation failed:", error);
      typingIndicator.remove();
      if (streamedText) {
        if (getSelectedMode() === "code") renderCodeResponse(body, streamedText);
        messages.push({ role: "assistant", content: streamedText });
        saveConversation();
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
    renderConversation(messages);
    messageInput.focus();
  });
}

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
