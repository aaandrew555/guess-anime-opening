begin;

-- Keep game questions and answers outside the exposed public schema
create table quiz_private.games (
    room_id uuid primary key references public.rooms(id) on delete cascade,
    game_id uuid not null default gen_random_uuid(),
    round_no integer not null default 1,
    candidate integer not null default 1,
    phase text not null default 'guess' check (phase in ('guess', 'reveal', 'finished')),
    starts_at timestamptz not null,
    deadline timestamptz not null,
    total integer not null check (total between 1 and 20),
    pool_size integer not null,
    completed integer not null default 0
);
create table quiz_private.game_questions (
    room_id uuid not null references quiz_private.games(room_id) on delete cascade,
    position integer not null,
    question jsonb not null,
    scored boolean not null default false,
    primary key (room_id, position)
);
create table quiz_private.game_guesses (
    room_id uuid not null,
    position integer not null,
    user_id uuid not null references public.profiles(id) on delete cascade,
    choice text not null,
    correct boolean not null,
    primary key (room_id, position, user_id),
    foreign key (room_id, position) references quiz_private.game_questions(room_id, position) on delete cascade
);
alter table quiz_private.games enable row level security;
alter table quiz_private.game_questions enable row level security;
alter table quiz_private.game_guesses enable row level security;
revoke all on quiz_private.games, quiz_private.game_questions, quiz_private.game_guesses from public, anon, authenticated;

-- Start only through the trusted Next.js backend after checking the host again
create function public.quiz_start_game(p_room_id uuid, p_host_id uuid, p_questions jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_room public.rooms%rowtype;
    v_count integer;
    v_start timestamptz;
begin
    select * into v_room from public.rooms where id = p_room_id for update;
    if not found or p_host_id is null or v_room.host_id <> p_host_id
        or v_room.status <> 'waiting' then raise exception 'Only the waiting room host can start'; end if;
    if (select count(*) from public.room_players where room_id = p_room_id) < 2
        or exists (select 1 from public.room_players where room_id = p_room_id and not ready) then
        raise exception 'At least two players must be ready';
    end if;
    if jsonb_typeof(p_questions) is distinct from 'array' then raise exception 'Invalid question pool'; end if;
    v_count := jsonb_array_length(p_questions);
    if v_count < v_room.round_count or v_count > 100 then raise exception 'Not enough openings for these settings'; end if;
    if exists (select 1 from jsonb_array_elements(p_questions) q(value)
        where jsonb_typeof(value->'answer') is distinct from 'string'
           or jsonb_typeof(value->'options') is distinct from 'array'
           or jsonb_typeof(value->'sources') is distinct from 'array'
           or not coalesce((value->'options') ? (value->>'answer'), false)) then
        raise exception 'Invalid question data';
    end if;
    v_start := clock_timestamp() + interval '8 seconds';
    insert into quiz_private.games(room_id, starts_at, deadline, total, pool_size)
        values (p_room_id, v_start, v_start + make_interval(secs => v_room.guess_seconds), v_room.round_count, v_count);
    insert into quiz_private.game_questions(room_id, position, question)
        select p_room_id, ordinality::integer, value from jsonb_array_elements(p_questions) with ordinality;
    update public.rooms set status = 'playing', revision = revision + 1 where id = p_room_id;
end;
$$;
revoke all on function public.quiz_start_game(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.quiz_start_game(uuid, uuid, jsonb) to service_role;

-- Advance a round under the caller's room lock
create function quiz_private.advance_game(p_room_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
    g quiz_private.games%rowtype;
    r public.rooms%rowtype;
    v_now timestamptz := clock_timestamp();
    v_start timestamptz;
begin
    select * into r from public.rooms where id = p_room_id;
    if r.status is distinct from 'playing' then return; end if;
    select * into g from quiz_private.games where room_id = p_room_id;
    if not found then return; end if;
    if g.phase = 'guess' and (v_now >= g.deadline or (v_now >= g.starts_at and not exists (
        select 1 from public.room_players rp where rp.room_id = p_room_id
        and not exists (select 1 from quiz_private.game_guesses gg
            where gg.room_id = p_room_id and gg.position = g.candidate and gg.user_id = rp.user_id)
    ))) then
        update quiz_private.game_questions set scored = true where room_id = p_room_id and position = g.candidate;
        update quiz_private.games set phase = 'reveal', completed = completed + 1,
            deadline = v_now + interval '6 seconds' where room_id = p_room_id;
    elsif g.phase = 'reveal' and v_now >= g.deadline then
        if g.completed >= g.total or g.candidate >= g.pool_size then
            update quiz_private.games set phase = 'finished' where room_id = p_room_id;
            update public.rooms set status = 'finished', revision = revision + 1 where id = p_room_id;
            return;
        end if;
        v_start := v_now + interval '8 seconds';
        update quiz_private.games set phase = 'guess', round_no = completed + 1, candidate = candidate + 1,
            starts_at = v_start, deadline = v_start + make_interval(secs => r.guess_seconds)
            where room_id = p_room_id;
    else
        return;
    end if;
    update public.rooms set revision = revision + 1 where id = p_room_id;
end;
$$;
revoke all on function quiz_private.advance_game(uuid) from public, anon, authenticated;

-- Return only the current public question, revealing answers after scoring
create function public.quiz_game_snapshot(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    r public.rooms%rowtype;
    g quiz_private.games%rowtype;
    q jsonb;
    result jsonb;
    game jsonb;
    v_choice text;
    v_answered integer;
    v_leaderboard jsonb;
begin
    if v_user is null or not quiz_private.is_room_member(p_room_id) then return null; end if;
    select * into r from public.rooms where id = p_room_id for update;
    if not found or not quiz_private.is_room_member(p_room_id) then return null; end if;
    perform quiz_private.advance_game(p_room_id);
    result := public.quiz_room_snapshot(p_room_id);
    select * into g from quiz_private.games where room_id = p_room_id;
    if found then
        select question into q from quiz_private.game_questions where room_id = p_room_id and position = g.candidate;
        select choice into v_choice from quiz_private.game_guesses where room_id = p_room_id and position = g.candidate and user_id = v_user;
        select count(*) into v_answered from quiz_private.game_guesses gg join public.room_players rp
            on rp.room_id = gg.room_id and rp.user_id = gg.user_id
            where gg.room_id = p_room_id and gg.position = g.candidate;
        select coalesce(jsonb_agg(to_jsonb(s) order by s.score desc, s.username, s.user_id), '[]'::jsonb) into v_leaderboard
        from (
            select rp.user_id, p.username, (select count(*) from quiz_private.game_guesses gg
                join quiz_private.game_questions qq on qq.room_id = gg.room_id and qq.position = gg.position
                where gg.room_id = p_room_id and gg.user_id = rp.user_id and gg.correct and qq.scored) as score
            from public.room_players rp join public.profiles p on p.id = rp.user_id where rp.room_id = p_room_id
        ) s;
        game := jsonb_build_object('game_id', g.game_id, 'phase', g.phase, 'round', g.round_no, 'candidate', g.candidate,
            'starts_at', g.starts_at, 'deadline', g.deadline, 'total', g.total, 'completed', g.completed,
            'choice', v_choice, 'answered', v_answered, 'leaderboard', v_leaderboard,
            'question', case when g.phase = 'guess' then jsonb_build_object('sources', q->'sources', 'options', q->'options')
                when g.phase = 'reveal' then jsonb_build_object('options', q->'options', 'answer', q->'answer', 'song', q->'song', 'artist', q->'artist')
                else null end);
    end if;
    return result || jsonb_build_object('game', game, 'server_now', clock_timestamp());
end;
$$;
revoke all on function public.quiz_game_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.quiz_game_snapshot(uuid) to authenticated;

-- Submit one guess or replace a broken opening for everyone without scoring it
create function public.quiz_game_action(p_room_id uuid, p_action text, p_game_id uuid, p_candidate integer default null, p_choice text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    r public.rooms%rowtype;
    g quiz_private.games%rowtype;
    q jsonb;
    v_now timestamptz;
    v_start timestamptz;
begin
    if v_user is null or not quiz_private.is_room_member(p_room_id) then raise exception 'Access denied'; end if;
    select * into r from public.rooms where id = p_room_id for update;
    if not found or not quiz_private.is_room_member(p_room_id) then raise exception 'Access denied'; end if;
    select * into g from quiz_private.games where room_id = p_room_id;
    if not found or p_game_id is distinct from g.game_id then return false; end if;
    if p_action = 'reset' then
        if r.host_id <> v_user or r.status = 'waiting' then raise exception 'Only the host can reset a game'; end if;
        delete from quiz_private.games where room_id = p_room_id;
        update public.room_players set ready = false where room_id = p_room_id;
        update public.rooms set status = 'waiting', revision = revision + 1 where id = p_room_id;
        return true;
    end if;
    perform quiz_private.advance_game(p_room_id);
    select * into g from quiz_private.games where room_id = p_room_id;
    if not found or g.phase <> 'guess' or p_candidate is distinct from g.candidate then return false; end if;
    v_now := clock_timestamp();
    if v_now >= g.deadline then return false; end if;
    if p_action = 'guess' then
        if v_now < g.starts_at then raise exception 'The round has not started yet'; end if;
        select question into q from quiz_private.game_questions where room_id = p_room_id and position = g.candidate;
        if p_choice is null or not ((q->'options') ? p_choice) then raise exception 'Invalid answer option'; end if;
        insert into quiz_private.game_guesses(room_id, position, user_id, choice, correct)
            values (p_room_id, g.candidate, v_user, p_choice, p_choice = (q->>'answer')) on conflict do nothing;
        update public.rooms set revision = revision + 1 where id = p_room_id;
        perform quiz_private.advance_game(p_room_id);
    elsif p_action = 'unavailable' then
        -- Only an unanswered player can report failure; the finite pool bounds replacements
        if exists (select 1 from quiz_private.game_guesses where room_id = p_room_id and position = g.candidate and user_id = v_user) then return false; end if;
        if g.candidate >= g.pool_size then
            update quiz_private.games set phase = 'finished' where room_id = p_room_id;
            update public.rooms set status = 'finished', revision = revision + 1 where id = p_room_id;
        else
            v_start := v_now + interval '8 seconds';
            update quiz_private.games set candidate = candidate + 1, starts_at = v_start,
                deadline = v_start + make_interval(secs => r.guess_seconds) where room_id = p_room_id;
            update public.rooms set revision = revision + 1 where id = p_room_id;
        end if;
    else
        raise exception 'Unknown game action';
    end if;
    return true;
end;
$$;
revoke all on function public.quiz_game_action(uuid, text, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.quiz_game_action(uuid, text, uuid, integer, text) to authenticated;

-- Permit leaving or closing an active game while preserving host transfer
create or replace function public.quiz_room_action(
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
    if v_room.status <> 'waiting' and p_action in ('ready', 'settings') then
        raise exception 'Room is not in the lobby';
    end if;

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


commit;
