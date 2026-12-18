import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { requireUser, isAuthResponse, corsHeaders } from "../_shared/auth.ts";
import { analyzeRinImage } from "../_shared/rin-image-analysis.ts";
import { generateRinImage } from "../_shared/rin-image-generation.ts";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = "image/(?:jpeg|png|webp|heic|heif)";

function parseDataUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3) + 32) return null;
  const image = new RegExp(`^data:(${IMAGE_TYPES});base64,([A-Za-z0-9+/]+={0,2})$`).exec(value);
  if (!image || image[2].length % 4 !== 0) return null;
  const size = image[2].length / 4 * 3 - (image[2].match(/=+$/)?.[0].length ?? 0);
  if (size <= 0 || size > MAX_IMAGE_BYTES) return null;
  return { base64: image[2], mimeType: image[1] };
}

function reply(body: object, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const auth = await requireUser(req);
    if (isAuthResponse(auth)) return auth;
    if (req.method !== "POST") return reply({ error: "Use POST for media requests." }, 405);
    const input = await req.json().catch(() => null);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return reply({ error: "Invalid media request." }, 400);
    }
    const { action, image_data, prompt } = input;
    if (prompt != null && (typeof prompt !== "string" || prompt.length > 4000)) {
      return reply({ error: "Use a text prompt no longer than 4,000 characters." }, 400);
    }

    if (action === "analyze" || action === "ocr") {
      const image = parseDataUrl(image_data);
      if (!image) {
        return reply({ error: "Choose a JPEG, PNG, WebP, HEIC or HEIF image up to 5 MB." }, 400);
      }

      const systemPrompt = action === "ocr"
        ? "You are an OCR specialist. Extract ALL text visible in this image. Return the extracted text exactly as it appears, preserving formatting where possible. If no text is found, say 'No text detected in this image.'"
        : "You are an expert image analyst. Provide a detailed, structured analysis of this image including: what you see, key elements, colors, composition, context, and any notable details.";

      const { base64, mimeType } = image;
      const analysis = await analyzeRinImage(base64, mimeType, prompt?.trim() || systemPrompt, req.signal);
      if (analysis.ok === true) return reply({ result: analysis.text });
      const failures = {
        analysis_unconfigured: [503, "Rin's image analysis provider isn't connected."],
        analysis_busy: [503, "Rin's image analysis provider is busy. Try again later."],
        analysis_failed: [502, "Rin couldn't analyze this image."],
      } as const;
      const [status, message] = failures[analysis.code];
      return reply({ code: analysis.code, error: message }, status);
    }

    if (action === "generate") {
      const image = await generateRinImage(prompt?.trim() ?? "", req.signal);
      if (image.ok === true) return reply({ image_url: image.imageUrl });
      const errors = {
        generation_unconfigured: [503, "Rin's image generator isn't connected."],
        generation_prompt: [400, "Use a plain-text image description."],
        generation_busy: [503, "Rin's image generator is busy. Try again later."],
        generation_timeout: [504, "Rin's image generator didn't respond in time."],
        generation_failed: [502, "Rin couldn't generate an image."],
      } as const;
      const [status, message] = errors[image.code];
      return reply({ code: image.code, error: message }, status);
    }

    return new Response(JSON.stringify({ error: "Invalid action. Use: analyze, generate, or ocr" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Multimodal request failed", error instanceof Error ? error.name : "unknown");
    return reply({ error: "Rin could not process this media request." }, 500);
  }
});
