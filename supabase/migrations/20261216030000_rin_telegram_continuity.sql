-- Only the verified Telegram link flow can mark a private chat as eligible.
alter table public.bot_channel_links
  add column if not exists continuity_confirmed_at timestamptz;

-- Preserve the existing browser behavior for other chat platforms.
alter policy "Users create their own channel links" on public.bot_channel_links
  with check (auth.uid() = user_id and platform <> 'telegram');
alter policy "Users update their own channel links" on public.bot_channel_links
  using (auth.uid() = user_id and platform <> 'telegram')
  with check (auth.uid() = user_id and platform <> 'telegram');

create function public.rin_telegram_conversation(p_conversation_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_link uuid;
  v_conversation uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  -- Never select a Telegram destination on behalf of the user if ambiguous.
  select min(id::text)::uuid into v_link
    from public.bot_channel_links
    where user_id = v_user and platform = 'telegram'
      and continuity_confirmed_at is not null
    having count(*) = 1;

  if v_link is null then
    raise exception 'Confirm exactly one private Telegram chat in Connected Accounts'
      using errcode = '22023';
  end if;

  if p_conversation_id is null then
    select c.id into v_conversation
      from public.bot_channel_links l
      join public.conversations c on c.id = l.conversation_id and c.user_id = v_user
      where l.id = v_link and l.user_id = v_user and l.platform = 'telegram'
        and l.continuity_confirmed_at is not null;
    return v_conversation;
  end if;

  -- Resolve ownership in the same statement as the link update.
  update public.bot_channel_links l
     set conversation_id = c.id
    from public.conversations c
    where l.id = v_link and l.user_id = v_user and l.platform = 'telegram'
      and l.continuity_confirmed_at is not null
      and c.id = p_conversation_id and c.user_id = v_user
    returning l.conversation_id into v_conversation;

  if v_conversation is null then
    raise exception 'Conversation or Telegram link is unavailable' using errcode = '22023';
  end if;
  return v_conversation;
end;
$$;

revoke all on function public.rin_telegram_conversation(uuid) from public;
grant execute on function public.rin_telegram_conversation(uuid) to authenticated;
