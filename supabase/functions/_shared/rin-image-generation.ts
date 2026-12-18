// Calls only the owner's explicitly configured stable-diffusion.cpp worker.
// No hosted/paid fallback. Prompts are text, not worker API extensions.
import { readMediaJSON } from "./rin-media-json.ts";
const WORKER_TIMEOUT_MS = 65_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PNG_BASE64 = 1_500_000;

export type RinImageGeneration =
  | { ok: true; imageUrl: string }
  | { ok: false; code: "generation_unconfigured" | "generation_prompt" |
      "generation_busy" | "generation_timeout" | "generation_failed" };

function workerConfig() {
  const origin = Deno.env.get("RIN_IMAGE_WORKER_ORIGIN")?.trim();
  const token = Deno.env.get("RIN_IMAGE_WORKER_TOKEN")?.trim();
  if (!origin || !token || /[^!-~]/.test(token)) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { url: new URL("/v1/images/generations", url), token };
  } catch {
    return null;
  }
}

function isPNGBase64(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 44 || value.length > MAX_PNG_BASE64 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  // Check the PNG signature and first chunk, not a provider-supplied MIME alone.
  const header = atob(value.slice(0, 32));
  return header.startsWith("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR");
}

export function isGenerationPrompt(prompt: string) {
  return Boolean(prompt.trim()) && !/sd_cpp_extra_args/i.test(prompt);
}

export async function generateRinImage(prompt: string, signal: AbortSignal): Promise<RinImageGeneration> {
  if (!isGenerationPrompt(prompt)) return { ok: false, code: "generation_prompt" };
  const worker = workerConfig();
  if (!worker) return { ok: false, code: "generation_unconfigured" };
  const timeout = AbortSignal.timeout(WORKER_TIMEOUT_MS);
  try {
    if (signal.aborted) return { ok: false, code: "generation_failed" };
    const response = await fetch(worker.url, {
      method: "POST",
      signal: AbortSignal.any([signal, timeout]),
      redirect: "error",
      headers: { Authorization: `Bearer ${worker.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, n: 1, size: "512x512", output_format: "png" }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, code: [429, 503].includes(response.status) ? "generation_busy" : "generation_failed" };
    }
    const parsed = await readMediaJSON(response, MAX_RESPONSE_BYTES) as { output_format?: string; data?: Array<{ b64_json?: string }> } | null;
    const encoded = parsed?.data?.[0]?.b64_json;
    if (parsed?.output_format !== "png" || !Array.isArray(parsed.data) || parsed.data.length !== 1 || !isPNGBase64(encoded)) {
      return { ok: false, code: "generation_failed" };
    }
    return { ok: true, imageUrl: `data:image/png;base64,${encoded}` };
  } catch {
    return { ok: false, code: timeout.aborted ? "generation_timeout" : "generation_failed" };
  }
}
