// worker.js — runs the AI model in the background so the page never freezes.
import { pipeline, TextStreamer } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";

let generator = null;

self.onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      const next = await pipeline("text-generation", msg.modelId, {
        device: msg.device,
        dtype: msg.dtype,
        progress_callback: (info) => {
          if (info.status === "progress") self.postMessage({ type: "progress", id: msg.id, info });
        }
      });
      const old = generator;
      generator = next;
      try { await old?.dispose?.(); } catch (_) { /* ignore */ }
      self.postMessage({ type: "loaded", id: msg.id });
    } else if (msg.type === "generate") {
      if (!generator) throw new Error("Model is not loaded yet.");
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text) => {
          if (text) self.postMessage({ type: "chunk", id: msg.id, text });
        }
      });
      const result = await generator(msg.messages, { ...msg.options, streamer });
      const generated = result[0].generated_text;
      const text = Array.isArray(generated) ? generated[generated.length - 1].content : generated;
      self.postMessage({ type: "done", id: msg.id, text });
    }
  } catch (error) {
    self.postMessage({ type: "error", id: msg.id, message: String(error?.message || error) });
  }
};