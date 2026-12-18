// Web photo/OCR only. An image-capable model is a requirement, not an optional
// preference; never downgrade to text chat or a rotating generic model.
import { readMediaJSON } from "./rin-media-json.ts";

const VISION_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent";

export type RinImageAnalysis =
  | { ok: true; text: string }
  | { ok: false; code: "analysis_unconfigured" | "analysis_busy" | "analysis_failed" };

export async function analyzeRinImage(
  base64: string, mimeType: string, prompt: string, signal: AbortSignal,
): Promise<RinImageAnalysis> {
  // Operator supplies a separate key from a verified free-tier project.
  // A key's billing status cannot be inferred from its value.
  const key = Deno.env.get("RIN_WEB_VISION_API_KEY")?.trim();
  if (!key) return { ok: false, code: "analysis_unconfigured" };
  if (signal.aborted) return { ok: false, code: "analysis_failed" };
  try {
    const response = await fetch(VISION_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ inlineData: { mimeType, data: base64 } }, { text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1600 },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, code: [429, 503].includes(response.status) ? "analysis_busy" : "analysis_failed" };
    }
    const result = await readMediaJSON(response, 128 * 1024) as {
      candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    } | null;
    const candidate = result?.candidates?.[0];
    if (candidate?.finishReason !== "STOP" || !Array.isArray(candidate.content?.parts)) {
      return { ok: false, code: "analysis_failed" };
    }
    const text = candidate.content.parts
      .filter(p => p && !p.thought && typeof p.text === "string")
      .map(p => p.text)
      .join("").trim();
    return text ? { ok: true, text } : { ok: false, code: "analysis_failed" };
  } catch {
    return { ok: false, code: "analysis_failed" };
  }
}
