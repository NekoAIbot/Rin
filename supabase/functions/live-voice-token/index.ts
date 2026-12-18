import { createClient } from "npm:@supabase/supabase-js@2.90.1";
import { AccessToken } from "npm:livekit-server-sdk@2.20.2";
import { RoomAgentDispatch, RoomConfiguration, TrackSource } from "npm:@livekit/protocol@1.56.0";
import { AGENT, makeLiveVoiceHandler, TOKEN_SECONDS } from "./handler.ts";

Deno.serve(makeLiveVoiceHandler({
  env: (key) => Deno.env.get(key),
  async getUser(accessToken) {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !key) throw new Error("Authentication not configured");
    const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await supabase.auth.getUser(accessToken);
    return error ? null : data.user?.id ?? null;
  },
  async issue(config, identity, room) {
    const token = new AccessToken(config.key, config.secret, { identity, ttl: TOKEN_SECONDS });
    token.addGrant({
      room, roomJoin: true, canPublish: true, canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false,
    });
    token.roomConfig = new RoomConfiguration({
      agents: [new RoomAgentDispatch({ agentName: AGENT })],
      maxParticipants: 2, emptyTimeout: 10, departureTimeout: 10,
    });
    return await token.toJwt();
  },
}));
