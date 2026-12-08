begin;

-- Store rooms and their settings
create table public.rooms (
    id uuid primary key default gen_random_uuid(),
    code text not null unique check (code ~ '^[A-F0-9]{10}$'),
    host_id uuid not null references public.profiles(id) on delete cascade,
    status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
    round_count integer not null default 5 check (round_count between 1 and 20),
    guess_seconds integer not null default 20 check (guess_seconds between 5 and 60),
    revision bigint not null default 0,
    created_at timestamptz not null default now()
);

-- Store room membership and readiness
create table public.room_players (
    room_id uuid not null references public.rooms(id) on delete cascade,
    user_id uuid not null references public.profiles(id) on delete cascade,
    ready boolean not null default false,
    joined_at timestamptz not null default now(),
    primary key (room_id, user_id)
);
create index room_players_user_idx on public.room_players(user_id);

-- Limit direct database access to member-only room reads
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
revoke all on public.rooms, public.room_players from public, anon, authenticated;
grant select on public.rooms to authenticated;

create schema if not exists quiz_private;
revoke all on schema quiz_private from public, anon, authenticated;
grant usage on schema quiz_private to authenticated;

create function quiz_private.is_room_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.room_players
        where room_id = p_room_id and user_id = auth.uid()
    );
$$;
revoke all on function quiz_private.is_room_member(uuid) from public, anon, authenticated;
grant execute on function quiz_private.is_room_member(uuid) to authenticated;

create policy rooms_member_read on public.rooms for select to authenticated
using (quiz_private.is_room_member(id));

-- Create a room and its first player atomically
create function public.quiz_create_room()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    v_room uuid;
    v_code text;
begin
    if v_user is null or not exists (select 1 from public.profiles where id = v_user) then
        raise exception 'Choose a username before creating a room';
    end if;
    -- Serialize creation per user to limit abandoned rooms
    perform 1 from public.profiles where id = v_user for update;
    if (select count(*) from public.rooms where host_id = v_user) >= 5 then
        raise exception 'Close one of your existing rooms first (maximum 5)';
    end if;
    loop
        v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
        insert into public.rooms (code, host_id) values (v_code, v_user)
        on conflict (code) do nothing returning id into v_room;
        exit when v_room is not null;
    end loop;
    insert into public.room_players (room_id, user_id) values (v_room, v_user);
    return v_room;
end;
$$;

-- Join an existing room and enforce its capacity under a row lock
create function public.quiz_join_room(p_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    v_room public.rooms%rowtype;
begin
    if v_user is null or not exists (select 1 from public.profiles where id = v_user) then
        raise exception 'Choose a username before joining a room';
    end if;
    select * into v_room from public.rooms where code = upper(trim(p_code)) for update;
    if not found then raise exception 'Room not found'; end if;
    if exists (select 1 from public.room_players where room_id = v_room.id and user_id = v_user) then
        return v_room.id;
    end if;
    if v_room.status <> 'waiting' then raise exception 'This room is not accepting players'; end if;
    if (select count(*) from public.room_players where room_id = v_room.id) >= 8 then
        raise exception 'Room is full';
    end if;
    insert into public.room_players (room_id, user_id) values (v_room.id, v_user);
    update public.rooms set revision = revision + 1 where id = v_room.id;
    return v_room.id;
end;
$$;

-- Return only the lobby information visible to a member
create function public.quiz_room_snapshot(p_room_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object(
        'room', to_jsonb(r),
        'players', coalesce((
            select jsonb_agg(jsonb_build_object(
                'user_id', rp.user_id,
                'username', p.username,
                'ready', rp.ready
            ) order by rp.joined_at, rp.user_id)
            from public.room_players rp join public.profiles p on p.id = rp.user_id
            where rp.room_id = r.id
        ), '[]'::jsonb)
    )
    from public.rooms r
    where r.id = p_room_id and quiz_private.is_room_member(r.id);
$$;

-- Change readiness, settings or membership using server-side permissions
create function public.quiz_room_action(
    p_room_id uuid,
    p_action text,
    p_ready boolean default null,
    p_round_count integer default null,
    p_guess_seconds integer default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    v_room public.rooms%rowtype;
    v_next_host uuid;
begin
    select * into v_room from public.rooms where id = p_room_id for update;
    if not found or v_user is null or not quiz_private.is_room_member(p_room_id) then
        raise exception 'Room not found or access denied';
    end if;
    if v_room.status <> 'waiting' then raise exception 'Room is not in the lobby'; end if;

    case p_action
        when 'ready' then
            if p_ready is null then raise exception 'Invalid readiness value'; end if;
            update public.room_players set ready = p_ready where room_id = p_room_id and user_id = v_user;
        when 'settings' then
            if v_room.host_id <> v_user then raise exception 'Only the host can change settings'; end if;
            if p_round_count is null or p_round_count not between 1 and 20
                or p_guess_seconds is null or p_guess_seconds not between 5 and 60 then
                raise exception 'Invalid room settings';
            end if;
            update public.rooms set round_count = p_round_count, guess_seconds = p_guess_seconds where id = p_room_id;
            update public.room_players set ready = false where room_id = p_room_id;
        when 'leave' then
            delete from public.room_players where room_id = p_room_id and user_id = v_user;
            if v_room.host_id = v_user then
                select user_id into v_next_host from public.room_players where room_id = p_room_id
                order by joined_at, user_id limit 1;
                if v_next_host is null then
                    delete from public.rooms where id = p_room_id;
                    return;
                end if;
                update public.rooms set host_id = v_next_host where id = p_room_id;
            end if;
        when 'close' then
            if v_room.host_id <> v_user then raise exception 'Only the host can close the room'; end if;
            delete from public.rooms where id = p_room_id;
            return;
        else raise exception 'Unknown room action';
    end case;

    -- Notify room subscribers after successful membership or settings changes
    update public.rooms set revision = revision + 1 where id = p_room_id;
end;
$$;

-- Grant only the narrow authenticated RPC entry points
revoke all on function public.quiz_create_room() from public, anon, authenticated;
revoke all on function public.quiz_join_room(text) from public, anon, authenticated;
revoke all on function public.quiz_room_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.quiz_room_action(uuid, text, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.quiz_create_room() to authenticated;
grant execute on function public.quiz_join_room(text) to authenticated;
grant execute on function public.quiz_room_snapshot(uuid) to authenticated;
grant execute on function public.quiz_room_action(uuid, text, boolean, integer, integer) to authenticated;

-- Enable room update notifications without publishing the player table
DO $$
begin
    if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        create publication supabase_realtime;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'rooms') then
        alter publication supabase_realtime add table public.rooms;
    end if;
end;
$$;
commit;
