import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireUser, isAuthResponse, corsHeaders } from "../_shared/auth.ts";
import { describeImage, generateImage } from "../_shared/ai.ts";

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

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
      ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
      : null;

    if (action === "analyze" || action === "ocr") {
      const image = parseDataUrl(image_data);
      if (!image) {
        return reply({ error: "Choose a JPEG, PNG, WebP, HEIC or HEIF image up to 5 MB." }, 400);
      }

      const systemPrompt = action === "ocr"
        ? "You are an OCR specialist. Extract ALL text visible in this image. Return the extracted text exactly as it appears, preserving formatting where possible. If no text is found, say 'No text detected in this image.'"
        : "You are an expert image analyst. Provide a detailed, structured analysis of this image including: what you see, key elements, colors, composition, context, and any notable details.";

      const { base64, mimeType } = image;
      const ai = await describeImage(base64, mimeType, prompt?.trim() || systemPrompt, supabase, "multimodal-analyze");
      if (ai.provider === "none" || !ai.text?.trim()) {
        console.error("Vision unavailable:", ai.attempts.map(({ provider, status }) => ({ provider, status })));
        return reply({ error: "Image analysis is temporarily unavailable." }, 502);
      }

      return new Response(JSON.stringify({ result: ai.text }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "generate") {
      if (!prompt?.trim()) {
        return new Response(JSON.stringify({ error: "prompt is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const image = await generateImage(prompt);
      if (!image.ok) {
        console.error("Image generation did not return an image");
        return new Response(JSON.stringify({ error: "Image generation failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ image_url: image.imageUrl, text: image.text }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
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
