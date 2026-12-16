// Run against an isolated PostgreSQL fixture via an explicitly installed PGlite.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "10000000-0000-0000-0000-000000000001";
const other = "10000000-0000-0000-0000-000000000002";
const thread = "20000000-0000-0000-0000-000000000001";
const otherThread = "20000000-0000-0000-0000-000000000002";
const link = "30000000-0000-0000-0000-000000000001";
const extra = "30000000-0000-0000-0000-000000000002";

try {
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.conversations (id uuid primary key, user_id uuid not null);
    create table public.bot_channel_links (
      id uuid primary key, user_id uuid not null, platform text not null,
      conversation_id uuid references public.conversations(id)
    );
    grant select, insert, update on public.bot_channel_links to authenticated;
    alter table public.bot_channel_links enable row level security;
    create policy "Users read their own channel links" on public.bot_channel_links
      for select to authenticated using (auth.uid() = user_id);
    create policy "Users create their own channel links" on public.bot_channel_links
      for insert to authenticated with check (auth.uid() = user_id);
    create policy "Users update their own channel links" on public.bot_channel_links
      for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
    insert into public.conversations values ('${thread}', '${owner}'), ('${otherThread}', '${other}');
    insert into public.bot_channel_links values ('${link}', '${owner}', 'telegram', null);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261216030000_rin_telegram_continuity.sql", import.meta.url), "utf8"));

  await db.exec("set role anon");
  await assert.rejects(db.query("select public.rin_telegram_conversation()"), /permission denied/i);
  await db.exec(`reset role; set role authenticated; set request.jwt.claim.sub = '${owner}'`);
  const call = async (id = null) => (await db.query(
    "select public.rin_telegram_conversation($1::uuid) as id", [id])).rows[0].id;
  await assert.rejects(call(thread), /confirm exactly one/i);
  await assert.rejects(db.query("insert into public.bot_channel_links(id,user_id,platform) values ($1,$2,'telegram')",
    [extra, owner]), /row-level security/i);
  const update = await db.query("update public.bot_channel_links set continuity_confirmed_at=now() where id=$1 returning id",
    [link]);
  assert.equal(update.rows.length, 0);

  await db.exec(`reset role; update public.bot_channel_links set continuity_confirmed_at = now() where id='${link}'; set role authenticated`);
  assert.equal(await call(), null);
  await assert.rejects(call(otherThread), /unavailable/i);
  assert.equal(await call(thread), thread);
  assert.equal(await call(), thread);
  await db.exec(`set request.jwt.claim.sub = '${other}'`);
  await assert.rejects(call(), /confirm exactly one/i);
  await db.exec(`reset role; update public.bot_channel_links set conversation_id='${otherThread}' where id='${link}';
    set role authenticated; set request.jwt.claim.sub='${owner}'`);
  assert.equal(await call(), null);

  await db.exec(`reset role; insert into public.bot_channel_links
    (id,user_id,platform,continuity_confirmed_at) values ('${extra}','${owner}','telegram',now()); set role authenticated`);
  await assert.rejects(call(thread), /confirm exactly one/i);
  console.log("PASS: anonymous, unconfirmed, forged, cross-owner, ambiguous, valid handoff, and stale ownership checks");
} finally {
  await db.close();
}
