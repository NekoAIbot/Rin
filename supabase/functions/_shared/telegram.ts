// Telegram Bot API helpers. The bot token is a project secret and never
// leaves the server.

const API = "https://api.telegram.org";

export function botToken(): string {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  return token;
}

/** Secret Telegram echoes back on every webhook call, derived from the token. */
export async function webhookSecret(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rin-telegram:${token}`));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function safeEqual(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function call(method: string, payload: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${API}/bot${botToken()}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.ok === false) {
    console.error(`Telegram ${method} failed [${res.status}]:`, JSON.stringify(body).slice(0, 500));
  }
  return body;
}

/** Telegram hard-caps messages at 4096 chars — split on paragraph boundaries. */
function chunk(text: string, size = 3800): string[] {
  if (text.length <= size) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf("\n\n", size);
    if (cut < size * 0.5) cut = rest.lastIndexOf("\n", size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(" ", size);
    if (cut <= 0) cut = size;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export async function sendMessage(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
  for (const part of chunk(text)) {
    await call("sendMessage", {
      chat_id: chatId,
      text: part,
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }
}

export async function sendChatAction(chatId: number | string, action = "typing") {
  await call("sendChatAction", { chat_id: chatId, action });
}

export async function readTelegramMedia(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length")) > max || !res.body) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function downloadFile(fileId: string, maxBytes = 8 * 1024 * 1024): Promise<{ bytes: Uint8Array; path: string } | null> {
  try {
    const info = await call("getFile", { file_id: fileId }) as { ok?: boolean; result?: { file_path?: string; file_size?: number } };
    const path = info?.result?.file_path;
    if (!path || (info.result?.file_size ?? 0) > maxBytes) return null;
    const res = await fetch(API + "/file/bot" + botToken() + "/" + path, {
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return null;
    const bytes = await readTelegramMedia(res, maxBytes);
    return bytes?.length ? { bytes, path } : null;
  } catch {
    console.error("Telegram media download unavailable");
    return null;
  }
}

function voiceFormat(audio: Uint8Array, mime: string): "ogg" | "mp3" | null {
  const ascii = (i: number, s: string) => i + s.length <= audio.length &&
    [...s].every((ch, p) => audio[i + p] === ch.charCodeAt(0));
  if (mime === "audio/ogg" && audio.length > 45 && ascii(0, "OggS") && audio[4] === 0 &&
      (audio[5] & 2) === 2 && audio[26] > 0 && ascii(27 + audio[26], "OpusHead")) return "ogg";
  if (mime !== "audio/mpeg" || audio.length < 24) return null;
  const tagged = ascii(0, "ID3");
  if (tagged && Array.from(audio.subarray(6, 10)).some(x => x > 127)) return null;
  const i = tagged ? 10 + (audio[6] << 21) + (audio[7] << 14) + (audio[8] << 7) + audio[9]
    + ((audio[5] & 0x10) !== 0 ? 10 : 0) : 0;
  return i + 4 < audio.length && audio[i] === 0xff && (audio[i + 1] & 0xe0) === 0xe0 &&
    (audio[i + 1] & 0x18) !== 8 && (audio[i + 1] & 6) === 2 &&
    (audio[i + 2] & 0xf0) !== 0 && (audio[i + 2] & 0xf0) !== 0xf0 ? "mp3" : null;
}

export async function sendVoiceReply(chatId: number | string, audio: Uint8Array, mime = "audio/ogg") {
  const format = voiceFormat(audio, mime);
  if (!format) return false;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("voice", new Blob([Uint8Array.from(audio)], { type: mime }), "rin." + format);
  const res = await fetch(API + "/bot" + botToken() + "/sendVoice", {
    method: "POST", body: form, signal: AbortSignal.timeout(8_000), redirect: "error",
  });
  const payload = await res.json().catch(() => null);
  const delivered = res.ok && payload?.ok === true && typeof payload?.result?.voice?.file_id === "string";
  if (!delivered) console.error("Telegram voice delivery not confirmed:", res.status);
  return delivered;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Send Aurora-initiated messages (rituals, insights) to someone's Telegram,
 * respecting their proactive preference. Silent no-op when unlinked.
 */
export async function notifyTelegram(supabase: any, userId: string, text: string): Promise<boolean> {
  if (!Deno.env.get("TELEGRAM_BOT_TOKEN")) return false;
  try {
    const { data: link } = await supabase
      .from("bot_channel_links")
      .select("external_id")
      .eq("user_id", userId)
      .eq("platform", "telegram")
      .maybeSingle();
    if (!link?.external_id) return false;

    const { data: settings } = await supabase
      .from("user_settings")
      .select("telegram_enabled, telegram_proactive")
      .eq("user_id", userId)
      .maybeSingle();
    if (settings && (settings.telegram_enabled === false || settings.telegram_proactive === false)) return false;

    await sendMessage(link.external_id, text);
    return true;
  } catch (e) {
    console.error("notifyTelegram failed:", e);
    return false;
  }
}
