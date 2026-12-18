export const AGENT = "rin-live-voice";
export const TOKEN_SECONDS = 90;
type Config = { origin: string; url: string; key: string; secret: string; users: Set<string> };
type Dependencies = {
  env: (key: string) => string | undefined;
  getUser: (accessToken: string) => Promise<string | null>;
  issue: (configuration: Config, identity: string, room: string) => Promise<string>;
  nonce?: () => string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function exactOrigin(value: string, protocol: string) {
  try {
    const u = new URL(value);
    return u.protocol === protocol && u.pathname === "/" && !u.username && !u.password
      && !u.search && !u.hash ? u.origin : null;
  } catch { return null; }
}

export function makeLiveVoiceHandler({ env, getUser, issue, nonce = () => crypto.randomUUID() }: Dependencies) {
  return async (request: Request) => {
    const origin = exactOrigin(env("RIN_LIVE_VOICE_WEB_ORIGIN") ?? "", "https:");
    const requestOrigin = request.headers.get("Origin");
    const cors = requestOrigin && origin === requestOrigin
      ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-rin-live-voice" }
      : {};
    const headers = { ...cors, "Cache-Control": "no-store", "Content-Type": "application/json", Vary: "Origin" };
    const send = (status: number, body: Record<string, string>) =>
      new Response(JSON.stringify(body), { status, headers });
    if (!origin || requestOrigin !== origin) return send(403, { error: "Live voice is unavailable for this web origin." });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return send(405, { error: "Method not allowed." });
    if (env("RIN_LIVE_VOICE_ENABLED") !== "true")
      return send(503, { error: "Live voice is not enabled." });
    if (request.headers.get("x-rin-live-voice") !== "start")
      return send(400, { error: "Start live voice explicitly." });

    const t = /^Bearer ([^\s]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
    if (!t || t.length > 8192) return send(401, { error: "Sign in to start live voice." });
    const config: Config = {
      origin,
      url: exactOrigin(env("RIN_LIVEKIT_URL") ?? "", "wss:") ?? "",
      key: env("RIN_LIVEKIT_API_KEY")?.trim() ?? "",
      secret: env("RIN_LIVEKIT_API_SECRET")?.trim() ?? "",
      users: new Set((env("RIN_LIVE_VOICE_USER_IDS") ?? "").split(",").map(x => x.trim().toLowerCase()).filter(x => uuid.test(x))),
    };
    if (!config.url || !config.key || config.secret.length < 32 || config.users.size === 0)
      return send(503, { error: "Live voice is not configured." });

    try {
      const user = await getUser(t);
      if (!user) return send(401, { error: "Sign in to start live voice." });
      if (!config.users.has(user.toLowerCase())) return send(403, { error: "This account is not enabled for the live voice pilot." });
      // Random identifiers limit room access and do not reveal the account ID or chat history to the RTC server.
      const identity = "user-" + nonce();
      const room = "rin-voice-" + nonce();
      return send(200, { serverUrl: config.url, participantToken: await issue(config, identity, room) });
    } catch {
      // Signing keys, participant tokens, and upstream error bodies never go to logs or callers.
      return send(503, { error: "Rin could not start live voice." });
    }
  };
}
