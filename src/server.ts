import "dotenv/config";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import OpenAI, { toFile } from "openai";
import type {
  EasyInputMessage,
  ResponseInputMessageContentList,
} from "openai/resources/responses/responses.js";

const MODELS = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gpt-6.1-terra",
  "gpt-6-luna",
] as const;

type ModelId = (typeof MODELS)[number];

const DEFAULT_MODEL: ModelId = "gpt-6-luna";
const MAX_CHAT_BODY_BYTES = 20 * 1024 * 1024; // 20 MB (supports multiple images)
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_IMAGES_PER_MESSAGE = 4;
const ALLOWED_IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const ALLOWED_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "fable",
  "nova",
  "onyx",
  "sage",
  "shimmer",
  "verse",
] as const;

type VoiceId = (typeof ALLOWED_VOICES)[number];

const AUDIO_EXT_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
};

const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const PORT = Number.parseInt(process.env.PORT ?? "3000", 10) || 3000;
const HOST = process.env.HOST ?? "127.0.0.1";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const apiKey = process.env.OPENAI_API_KEY?.trim();
const client = apiKey ? new OpenAI({ apiKey }) : null;

function isAllowedModel(value: unknown): value is ModelId {
  return typeof value === "string" && (MODELS as readonly string[]).includes(value);
}

function isAllowedVoice(value: unknown): value is VoiceId {
  return typeof value === "string" && (ALLOWED_VOICES as readonly string[]).includes(value);
}

interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
  images?: string[];
}

function parseMessages(raw: unknown): ChatMessageInput[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const parsed: ChatMessageInput[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { role, content, images } = item as {
      role?: unknown;
      content?: unknown;
      images?: unknown;
    };

    if (role !== "user" && role !== "assistant") return null;
    if (content !== undefined && typeof content !== "string") return null;

    const text = typeof content === "string" ? content : "";
    const validImages: string[] = [];

    if (role === "user" && images !== undefined) {
      if (!Array.isArray(images) || images.length > MAX_IMAGES_PER_MESSAGE) {
        return null;
      }
      for (const img of images) {
        if (typeof img !== "string" || !ALLOWED_IMAGE_DATA_URL.test(img)) {
          return null;
        }
        validImages.push(img);
      }
    }

    if (!text.trim() && validImages.length === 0) continue;

    parsed.push({
      role,
      content: text,
      ...(validImages.length > 0 ? { images: validImages } : {}),
    });
  }

  return parsed.length > 0 ? parsed : null;
}

function toInputMessages(messages: ChatMessageInput[]): EasyInputMessage[] {
  return messages.map((msg) => {
    if (msg.role === "user" && msg.images && msg.images.length > 0) {
      const parts: ResponseInputMessageContentList = [];
      if (msg.content.trim()) {
        parts.push({ type: "input_text", text: msg.content });
      }
      for (const imageUrl of msg.images) {
        parts.push({
          type: "input_image",
          image_url: imageUrl,
          detail: "auto",
        });
      }
      return { role: "user", content: parts };
    }
    return { role: msg.role, content: msg.content };
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        req.destroy();
        reject(new Error("PAYLOAD_TOO_LARGE"));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const buffer = await readRawBody(req, maxBytes);
  try {
    const raw = buffer.toString("utf-8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("INVALID_JSON");
  }
}

function sendSseEvent(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function formatOpenAIError(error: unknown): { status: number; message: string } {
  if (error instanceof OpenAI.APIError) {
    return {
      status: error.status ?? 502,
      message: error.message || "OpenAI API request failed.",
    };
  }
  if (error instanceof Error) {
    return { status: 500, message: error.message };
  }
  return { status: 500, message: "An unexpected error occurred." };
}

async function handleChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!client) {
    sendJson(res, 500, {
      error: "OPENAI_API_KEY is not set. Add it to your .env file and restart the server.",
    });
    return;
  }

  let body: unknown;
  try {
    body = await readJsonBody(req, MAX_CHAT_BODY_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(res, 413, { error: "Request body is too large (max 20 MB)." });
      return;
    }
    sendJson(res, 400, { error: "Invalid JSON request body." });
    return;
  }

  if (!body || typeof body !== "object") {
    sendJson(res, 400, { error: "Request body must be a JSON object." });
    return;
  }

  const { model, messages, instructions } = body as {
    model?: unknown;
    messages?: unknown;
    instructions?: unknown;
  };

  if (!isAllowedModel(model)) {
    sendJson(res, 400, {
      error: `Invalid model. Choose one of: ${MODELS.join(", ")}`,
    });
    return;
  }

  const parsedMessages = parseMessages(messages);
  if (!parsedMessages) {
    sendJson(res, 400, {
      error: "Messages must contain valid text or up to 4 supported image data URLs (PNG, JPEG, WebP, GIF).",
    });
    return;
  }

  const input = toInputMessages(parsedMessages);
  const cleanInstructions =
    typeof instructions === "string" && instructions.trim().length > 0
      ? instructions.trim()
      : undefined;

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const abortController = new AbortController();
  let clientClosed = false;

  res.on("close", () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort();
    }
  });

  try {
    const stream = await client.responses.create(
      {
        model,
        input,
        ...(cleanInstructions ? { instructions: cleanInstructions } : {}),
        stream: true,
      },
      { signal: abortController.signal },
    );

    let responseId: string | null = null;
    let usage: unknown = null;

    for await (const event of stream) {
      if (clientClosed) break;

      if (event.type === "response.output_text.delta") {
        sendSseEvent(res, "delta", { text: event.delta });
      } else if (event.type === "response.completed") {
        responseId = event.response.id;
        usage = event.response.usage ?? null;
      } else if (event.type === "response.failed") {
        const message = event.response.error?.message ?? "Model response failed.";
        sendSseEvent(res, "error", { message });
        res.end();
        return;
      } else if (event.type === "error") {
        sendSseEvent(res, "error", { message: event.message });
        res.end();
        return;
      }
    }

    if (!clientClosed) {
      sendSseEvent(res, "done", { model, id: responseId, usage });
      res.end();
    }
  } catch (error) {
    if (clientClosed || abortController.signal.aborted) {
      if (!res.writableEnded) res.end();
      return;
    }
    const formatted = formatOpenAIError(error);
    sendSseEvent(res, "error", { message: formatted.message, status: formatted.status });
    res.end();
  }
}

async function handleTranscribe(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!client) {
    sendJson(res, 500, {
      error: "OPENAI_API_KEY is not set. Add it to your .env file and restart the server.",
    });
    return;
  }

  let audioBuffer: Buffer;
  try {
    audioBuffer = await readRawBody(req, MAX_AUDIO_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(res, 413, { error: "Audio clip is too large (max 15 MB)." });
      return;
    }
    sendJson(res, 400, { error: "Failed to read audio upload." });
    return;
  }

  if (audioBuffer.length === 0) {
    sendJson(res, 400, { error: "Audio recording is empty." });
    return;
  }

  const rawContentType = (req.headers["content-type"] ?? "audio/webm")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const ext = AUDIO_EXT_BY_MIME[rawContentType] ?? "webm";
  const mimeType = AUDIO_EXT_BY_MIME[rawContentType] ? rawContentType : "audio/webm";
  const fileName = `recording.${ext}`;

  const transcribeModels = ["gpt-transcribe", "gpt-4o-mini-transcribe", "whisper-1"] as const;
  let lastError: unknown = null;

  for (const model of transcribeModels) {
    try {
      const file = await toFile(audioBuffer, fileName, { type: mimeType });
      const result = await client.audio.transcriptions.create({
        model,
        file,
      });
      sendJson(res, 200, { text: result.text ?? "", model });
      return;
    } catch (error) {
      lastError = error;
      if (
        error instanceof OpenAI.APIError &&
        (error.status === 404 || error.code === "model_not_found")
      ) {
        continue;
      }
      break;
    }
  }

  const formatted = formatOpenAIError(lastError);
  sendJson(res, formatted.status, { error: formatted.message });
}

async function handleSpeech(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!client) {
    sendJson(res, 500, {
      error: "OPENAI_API_KEY is not set. Add it to your .env file and restart the server.",
    });
    return;
  }

  let body: unknown;
  try {
    body = await readJsonBody(req, 64 * 1024);
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(res, 413, { error: "Speech text request is too large." });
      return;
    }
    sendJson(res, 400, { error: "Invalid JSON request body." });
    return;
  }

  if (!body || typeof body !== "object") {
    sendJson(res, 400, { error: "Request body must be a JSON object." });
    return;
  }

  const { text, voice } = body as { text?: unknown; voice?: unknown };
  if (typeof text !== "string" || !text.trim()) {
    sendJson(res, 400, { error: "Text is required for speech synthesis." });
    return;
  }

  const selectedVoice: VoiceId = isAllowedVoice(voice) ? voice : "alloy";
  const clipped = text.trim().slice(0, 4096);

  try {
    const speech = await client.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: selectedVoice,
      input: clipped,
      response_format: "mp3",
    });

    const arrayBuffer = await speech.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Content-Length": buffer.length,
      "Cache-Control": "no-store",
    });
    res.end(buffer);
  } catch (error) {
    const formatted = formatOpenAIError(error);
    sendJson(res, formatted.status, { error: formatted.message });
  }
}

function serveStatic(pathname: string, res: ServerResponse): void {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(safePath);
  } catch {
    sendJson(res, 400, { error: "Bad request." });
    return;
  }

  const resolvedPath = path.resolve(PUBLIC_DIR, `.${decodedPath}`);
  if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== PUBLIC_DIR) {
    sendJson(res, 403, { error: "Forbidden." });
    return;
  }

  fs.stat(resolvedPath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      sendJson(res, 404, { error: "Not found." });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": stats.size,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });

    const readStream = fs.createReadStream(resolvedPath);
    readStream.on("error", () => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Failed to read static file." });
      } else {
        res.destroy();
      }
    });
    readStream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `${HOST}:${PORT}`}`);

  if (url.pathname === "/api/models" && method === "GET") {
    sendJson(res, 200, {
      models: MODELS,
      defaultModel: DEFAULT_MODEL,
      apiKeyConfigured: Boolean(client),
      voices: ALLOWED_VOICES,
      features: {
        images: true,
        voice: true,
      },
    });
    return;
  }

  if (url.pathname === "/api/chat" && method === "POST") {
    handleChat(req, res).catch((error) => {
      console.error("Unhandled chat error:", error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error." });
      } else if (!res.writableEnded) {
        sendSseEvent(res, "error", { message: "Internal server error." });
        res.end();
      }
    });
    return;
  }

  if (url.pathname === "/api/transcribe" && method === "POST") {
    handleTranscribe(req, res).catch((error) => {
      console.error("Unhandled transcribe error:", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Transcription failed." });
    });
    return;
  }

  if (url.pathname === "/api/speech" && method === "POST") {
    handleSpeech(req, res).catch((error) => {
      console.error("Unhandled speech error:", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Speech synthesis failed." });
    });
    return;
  }

  if (method === "GET" || method === "HEAD") {
    serveStatic(url.pathname, res);
    return;
  }

  sendJson(res, 405, { error: "Method not allowed." });
});

server.listen(PORT, HOST, () => {
  const status = client
    ? "OPENAI_API_KEY loaded from .env"
    : "WARNING: OPENAI_API_KEY not found in .env";
  console.log(`GPT Chat server running at http://${HOST}:${PORT}`);
  console.log(`Status: ${status}`);
  console.log(`Models: ${MODELS.join(", ")}`);
  console.log(`Features: text streaming, image upload, voice chat`);
});
