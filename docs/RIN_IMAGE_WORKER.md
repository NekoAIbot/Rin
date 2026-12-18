# Rin web images without Lovable or a paid image API

Rin's web client is an ordinary Vite build. Run `npm ci && npm run build` and
serve `dist/` from a static host you control, with single-page-app fallback.
Set that build's `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for
the intended Rin Supabase project. Keep private worker credentials out of the
browser. Register the approved frontend redirect/origin with the project's
auth settings before testing sign-in on a new host.

The repository's `supabase/config.toml` identifies the Rin backend and names
`multimodal` as a separate Edge Function. There is no checked-in deployment
workflow or independent frontend production hostname in the reviewed base;
its Capacitor preview URL is not evidence of one. The official Supabase CLI
can deploy the named function separately after normal authorization and
review; no migrations or unrelated functions are required by this patch.

## Enable generation only on a private, operator-owned worker

- Start a compatible [stable-diffusion.cpp server](https://github.com/leejet/stable-diffusion.cpp/blob/master/examples/server/README.md)
  with an appropriately licensed image model on available hardware. This
  patch does not install, download, or benchmark a model.
- Make only the documented [generation endpoint](https://github.com/leejet/stable-diffusion.cpp/blob/master/examples/server/api.md#openai-api)
  reachable from the Edge Function via an approved HTTPS ingress with a strong
  bearer key. Restrict access at that ingress and set a conservative queue,
  rate limit, and worker time/resource limits; overlapping users still share
  the same machine. Do not expose the server's model management or file APIs.
- Set the project's private `RIN_IMAGE_WORKER_ORIGIN` to the HTTPS origin
  (no path/query) and `RIN_IMAGE_WORKER_TOKEN` to its secret bearer key.
  Confirm that the origin actually reaches your own worker, not a third-party
  paid API. No account, token, or origin is created by Rin.
- Without both settings, Generate reports that the worker isn't connected and
  makes no provider call, even if a Gemini key is present. Google lists
  [Gemini 3.1 Flash Image](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-image)
  with no free API tier, so this route does not fall back to it.
- The bridge requests one 512×512 PNG and rejects unsupported output. Real
  output, latency, and handset rendering must be checked on the chosen worker.
  Self-hosting removes the provider charge per image; hardware and compute
  capacity still limit speed and volume. It is not a promise of unlimited use.

The image analysis and OCR paths are independent of this
worker. Tests use application code with mock transports and make no live
provider calls. Run `node tests/multimodal-offline.mjs` in the repository.

## Configure analysis and OCR separately

Set a private `RIN_WEB_VISION_API_KEY` only from a Gemini API project verified
to remain on the free tier; a key value alone cannot prove billing status.
[Gemini 3.6 Flash](https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash)
has image input support and a documented free tier. This route sends exactly
one request with the image and rejects incomplete or blocked responses. A
missing key, exhausted quota, or unavailable vision model does not route the
photo to generic Groq, OpenRouter, or the shared chat key. Normal chat and
Telegram behavior are unchanged. Review Google's applicable image data-use
terms before enabling this cloud vision route for personal images. Neither
auth nor a successful mocked test verifies production billing, provider
availability, or accuracy.
