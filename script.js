import { pipeline, TextStreamer } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";

const MODEL_ID = "smolai/SmolLM2-135M-Instruct";
const STORAGE_KEY = "codr.conversation.v1";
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
const tokenCountElement = document.getElementById("token-count");

let generator;
let tokenCount = 0;
let isGenerating = false;
let messages = loadConversation();

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function hideNotice() {
  notice.textContent = "";
  notice.hidden = true;
}

function loadConversation() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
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
    localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
  } catch (error) {
    console.error("Could not save the conversation:", error);
    showNotice("Codr couldn't save this conversation. Check your browser's storage settings.");
  }
}

function updateTokenCount() {
  tokenCountElement.textContent = new Intl.NumberFormat().format(tokenCount);
}

function countTokens(text) {
  return generator.tokenizer.encode(text, { add_special_tokens: false }).length;
}

function setModelStatus(label, state = "") {
  statusLabel.textContent = label;
  modelStatus.className = `model-status ${state}`.trim();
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

function updateComposerState() {
  messageInput.disabled = !generator || isGenerating;
  sendButton.disabled = !generator || isGenerating;
  clearButton.disabled = isGenerating;
  sendButton.classList.toggle("thinking", isGenerating);
  if (generator && !isGenerating) messageInput.focus();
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

    tokenCount = messages.reduce((total, message) => total + countTokens(message.content), 0);
    updateTokenCount();
    setModelStatus("Ready", "ready");
    loadingStatus.textContent = "Model ready";
    progressFill.style.width = "100%";
    progressBar.setAttribute("aria-valuenow", "100");
    loadingScreen.hidden = true;
    clearButton.disabled = false;
    updateComposerState();
  } catch (error) {
    console.error("Model initialization failed:", error);
    setModelStatus("Unavailable", "error");
    loadingScreen.hidden = true;
    showNotice(`Codr couldn't load the local model: ${error.message || error}`);
    clearButton.disabled = false;
  }
}

composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();
  if (!text || !generator || isGenerating) return;

  hideNotice();
  messages.push({ role: "user", content: text });
  tokenCount += countTokens(text);
  updateTokenCount();
  saveConversation();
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
    tokenCount += countTokens(reply);
    updateTokenCount();
    saveConversation();
  } catch (error) {
    console.error("Text generation failed:", error);
    typingIndicator.remove();
    if (streamedText) {
      messages.push({ role: "assistant", content: streamedText });
      tokenCount += countTokens(streamedText);
      updateTokenCount();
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
  tokenCount = 0;
  updateTokenCount();
  saveConversation();
  renderConversation();
  messageInput.focus();
});

initialize();
