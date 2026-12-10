begin;

-- Finish or reset running games before changing the round-selection rules
DO $$ begin
    if exists (select 1 from public.rooms where status = 'playing') then
        raise exception 'End active games before running the MAL migration';
    end if;
end $$;

-- Store imported lists privately and allow users to read only their own list
create table if not exists public.mal_lists (
    user_id uuid primary key references public.profiles(id) on delete cascade,
    username text not null check (username ~ '^[A-Za-z0-9_-]{1,32}$'),
    anime_ids integer[] not null default '{}',
    synced_at timestamptz not null default now()
);
alter table public.mal_lists enable row level security;
revoke all on public.mal_lists from public, anon, authenticated;
grant select on public.mal_lists to authenticated;
grant select, insert, update, delete on public.mal_lists to service_role;
drop policy if exists mal_own_read on public.mal_lists;
create policy mal_own_read on public.mal_lists for select to authenticated using (auth.uid() = user_id);

-- Default all new and existing rooms to personal lists and input guesses
alter table public.rooms add column if not exists pool_mode text not null default 'personal' check (pool_mode in ('personal', 'popular'));
alter table public.rooms add column if not exists answer_mode text not null default 'input' check (answer_mode in ('input', 'choice'));
alter table quiz_private.games add column if not exists slot_owners uuid[];
alter table quiz_private.game_questions add column if not exists attempted boolean not null default false;
alter table quiz_private.game_questions add column if not exists credited_owner uuid;

-- Return only a count, not the underlying watched IDs, to room members
create or replace function public.quiz_room_snapshot(p_room_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('room', to_jsonb(r), 'players', coalesce((
        select jsonb_agg(jsonb_build_object('user_id', rp.user_id, 'username', p.username,
            'ready', rp.ready, 'mal_count', coalesce(cardinality(m.anime_ids), 0)) order by rp.joined_at, rp.user_id)
        from public.room_players rp join public.profiles p on p.id = rp.user_id
        left join public.mal_lists m on m.user_id = rp.user_id where rp.room_id = r.id
    ), '[]'::jsonb)) from public.rooms r where r.id = p_room_id and quiz_private.is_room_member(r.id);
$$;

-- Validate new settings and reset readiness under the room lock
create or replace function public.quiz_room_settings(p_room_id uuid, p_round_count integer, p_guess_seconds integer, p_pool_mode text, p_answer_mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.rooms%rowtype;
begin
    select * into r from public.rooms where id = p_room_id for update;
    if not found or auth.uid() is null or r.host_id <> auth.uid() or r.status <> 'waiting' then raise exception 'Only the waiting room host can change settings'; end if;
    if p_round_count is null or p_round_count not between 1 and 20 or p_guess_seconds is null or p_guess_seconds not between 5 and 60
        or p_pool_mode is null or p_pool_mode not in ('personal','popular') or p_answer_mode is null or p_answer_mode not in ('input','choice') then
        raise exception 'Invalid room settings';
    end if;
    update public.rooms set round_count = p_round_count, guess_seconds = p_guess_seconds, pool_mode = p_pool_mode,
        answer_mode = p_answer_mode, revision = revision + 1 where id = p_room_id;
    update public.room_players set ready = false where room_id = p_room_id;
end;
$$;
revoke all on function public.quiz_room_settings(uuid, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.quiz_room_settings(uuid, integer, integer, text, text) to authenticated;

-- Match remaining personal round slots to distinct untried anime with augmenting paths
create or replace function quiz_private.pick_mal_candidate(p_room_id uuid, p_round integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
    g quiz_private.games%rowtype;
    r public.rooms%rowtype;
    assigned integer[];
    parents integer[];
    via integer[];
    visited boolean[];
    queue integer[];
    root integer;
    slot integer;
    other integer;
    head integer;
    free_candidate integer;
    picked integer;
    previous_slot integer;
    owner uuid;
    candidate_owner uuid;
begin
    select * into g from quiz_private.games where room_id = p_room_id;
    select * into r from public.rooms where id = p_room_id;
    if g.slot_owners is null then return null; end if;
    assigned := array_fill(0, array[g.total]);
    if r.pool_mode = 'personal' then
        for root in p_round..g.total loop
            if g.slot_owners[root] is null then continue; end if;
            parents := array_fill(0, array[g.total]);
            via := array_fill(0, array[g.total]);
            visited := array_fill(false, array[g.total]);
            visited[root] := true;
            queue := array[root]; head := 1;
            while head <= cardinality(queue) loop
                slot := queue[head]; head := head + 1;
                owner := g.slot_owners[slot];
                select qq.position into free_candidate from quiz_private.game_questions qq
                where qq.room_id = p_room_id and not qq.attempted
                    and (qq.question->'seen') ? owner::text and not (qq.position = any(assigned))
                order by qq.position limit 1;
                if free_candidate is not null then
                    assigned[slot] := free_candidate;
                    while parents[slot] <> 0 loop
                        previous_slot := parents[slot];
                        assigned[previous_slot] := via[slot];
                        slot := previous_slot;
                    end loop;
                    exit;
                end if;
                -- Search already reserved candidates for a route to a free candidate
                for other in p_round..g.total loop
                    if not visited[other] and assigned[other] <> 0 and exists (
                        select 1 from quiz_private.game_questions qq where qq.room_id = p_room_id
                        and qq.position = assigned[other] and (qq.question->'seen') ? owner::text
                    ) then
                        visited[other] := true;
                        parents[other] := slot;
                        via[other] := assigned[other];
                        queue := array_append(queue, other);
                    end if;
                end loop;
            end loop;
        end loop;
        picked := nullif(assigned[p_round], 0);
        candidate_owner := g.slot_owners[p_round];
        if picked is null then
            -- If the assigned player has no unused candidate, prefer another player's least-used list
            select qq.position, rp.user_id into picked, candidate_owner
            from quiz_private.game_questions qq
            cross join lateral jsonb_array_elements_text(qq.question->'seen') seen(value)
            join public.room_players rp on rp.room_id = p_room_id and rp.user_id::text = seen.value
            where qq.room_id = p_room_id and not qq.attempted
            order by (qq.position = any(assigned)),
                (select count(*) from quiz_private.game_questions old where old.room_id = p_room_id and old.scored and old.credited_owner = rp.user_id),
                random() limit 1;
        end if;
    end if;
    if picked is null then
        -- Only use the live popularity pool after personal candidates have run out
        select qq.position into picked from quiz_private.game_questions qq where qq.room_id = p_room_id
            and not qq.attempted and qq.question->>'popular' = 'true' order by qq.position limit 1;
        candidate_owner := null;
    end if;
    if picked is not null then
        update quiz_private.game_questions set attempted = true, credited_owner = candidate_owner where room_id = p_room_id and position = picked;
    end if;
    return picked;
end;
$$;
revoke all on function quiz_private.pick_mal_candidate(uuid, integer) from public, anon, authenticated;

-- Start with a trusted pool and reject a stale room revision
create or replace function public.quiz_start_mal_game(p_room_id uuid, p_host_id uuid, p_questions jsonb, p_slot_owners uuid[], p_revision bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
    r public.rooms%rowtype;
    n integer;
    first_candidate integer;
    start_time timestamptz;
begin
    select * into r from public.rooms where id = p_room_id for update;
    if not found or p_host_id is null or r.host_id <> p_host_id or r.status <> 'waiting' or r.revision is distinct from p_revision then
        raise exception 'Room changed while loading openings; try again';
    end if;
    if (select count(*) from public.room_players where room_id = p_room_id) < 2 or exists (select 1 from public.room_players where room_id = p_room_id and not ready) then
        raise exception 'At least two players must be ready';
    end if;
    if jsonb_typeof(p_questions) is distinct from 'array' or cardinality(p_slot_owners) is distinct from r.round_count then raise exception 'Invalid question pool'; end if;
    n := jsonb_array_length(p_questions);
    if n < r.round_count then raise exception 'Not enough openings'; end if;
    if exists (select 1 from jsonb_array_elements(p_questions) q(value) where
        jsonb_typeof(value->'answer') is distinct from 'string' or jsonb_typeof(value->'sources') is distinct from 'array'
        or jsonb_typeof(value->'options') is distinct from 'array' or jsonb_typeof(value->'malId') is distinct from 'number'
        or jsonb_typeof(value->'seen') is distinct from 'array' or jsonb_typeof(value->'popular') is distinct from 'boolean'
        or not coalesce((value->'options') ? (value->>'answer'), false)) then raise exception 'Invalid question data'; end if;
    start_time := clock_timestamp() + interval '8 seconds';
    insert into quiz_private.games(room_id, starts_at, deadline, total, pool_size, slot_owners)
        values (p_room_id, start_time, start_time + make_interval(secs => r.guess_seconds), r.round_count, n, p_slot_owners);
    insert into quiz_private.game_questions(room_id, position, question)
        select p_room_id, ordinality::integer, value from jsonb_array_elements(p_questions) with ordinality;
    first_candidate := quiz_private.pick_mal_candidate(p_room_id, 1);
    if first_candidate is null then raise exception 'No playable candidates'; end if;
    start_time := clock_timestamp() + interval '8 seconds';
    update quiz_private.games set candidate = first_candidate, starts_at = start_time, deadline = start_time + make_interval(secs => r.guess_seconds) where room_id = p_room_id;
    update public.rooms set status = 'playing', revision = revision + 1 where id = p_room_id;
end;
$$;
revoke all on function public.quiz_start_mal_game(uuid, uuid, jsonb, uuid[], bigint) from public, anon, authenticated;
grant execute on function public.quiz_start_mal_game(uuid, uuid, jsonb, uuid[], bigint) to service_role;
-- Prevent the old deployment from starting games without the new matching data
revoke execute on function public.quiz_start_game(uuid, uuid, jsonb) from service_role;

create or replace function quiz_private.advance_game(p_room_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
    g quiz_private.games%rowtype;
    r public.rooms%rowtype;
    v_now timestamptz := clock_timestamp();
    v_start timestamptz;
    v_next integer;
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
        if g.completed < g.total then
            v_next := quiz_private.pick_mal_candidate(p_room_id, g.completed + 1);
        end if;
        if g.completed >= g.total or v_next is null then
            update quiz_private.games set phase = 'finished' where room_id = p_room_id;
            update public.rooms set status = 'finished', revision = revision + 1 where id = p_room_id;
            return;
        end if;
        v_start := clock_timestamp() + interval '8 seconds';
        update quiz_private.games set phase = 'guess', round_no = completed + 1, candidate = v_next,
            starts_at = v_start, deadline = v_start + make_interval(secs => r.guess_seconds)
            where room_id = p_room_id;
    else
        return;
    end if;
    update public.rooms set revision = revision + 1 where id = p_room_id;
end;
$$;
revoke all on function quiz_private.advance_game(uuid) from public, anon, authenticated;


create or replace function public.quiz_game_snapshot(p_room_id uuid)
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
            select rp.user_id, p.username,
                case when g.phase = 'reveal' then (q->'seen') ? rp.user_id::text else null end as seen,
                case when g.phase = 'reveal' then (select gg.correct from quiz_private.game_guesses gg
                    where gg.room_id = p_room_id and gg.position = g.candidate and gg.user_id = rp.user_id) else null end as correct,
                (select count(*) from quiz_private.game_guesses gg
                join quiz_private.game_questions qq on qq.room_id = gg.room_id and qq.position = gg.position
                where gg.room_id = p_room_id and gg.user_id = rp.user_id and gg.correct and qq.scored) as score
            from public.room_players rp join public.profiles p on p.id = rp.user_id where rp.room_id = p_room_id
        ) s;
        game := jsonb_build_object('game_id', g.game_id, 'phase', g.phase, 'round', g.round_no, 'candidate', g.candidate,
            'starts_at', g.starts_at, 'deadline', g.deadline, 'total', g.total, 'completed', g.completed,
            'choice', v_choice, 'answered', v_answered, 'leaderboard', v_leaderboard,
            'answer_mode', r.answer_mode,
            'question', case when g.phase = 'guess' then jsonb_build_object('sources', q->'sources', 'options', case when r.answer_mode = 'choice' then q->'options' else '[]'::jsonb end)
                when g.phase = 'reveal' then jsonb_build_object('options', q->'options', 'answer', q->'answer', 'song', q->'song', 'artist', q->'artist', 'malId', q->'malId')
                else null end);
    end if;
    return result || jsonb_build_object('game', game, 'server_now', clock_timestamp());
end;
$$;
revoke all on function public.quiz_game_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.quiz_game_snapshot(uuid) to authenticated;


create or replace function public.quiz_game_action(p_room_id uuid, p_action text, p_game_id uuid, p_candidate integer default null, p_choice text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    v_user uuid := auth.uid();
    r public.rooms%rowtype;
    g quiz_private.games%rowtype;
    q jsonb;
    v_now timestamptz;
    v_start timestamptz;
    v_next integer;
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
        if p_choice is null or (r.answer_mode = 'choice' and not ((q->'options') ? p_choice))
            or (r.answer_mode = 'input' and p_choice !~ '^[1-9][0-9]{0,9}$') then raise exception 'Invalid answer'; end if;
        insert into quiz_private.game_guesses(room_id, position, user_id, choice, correct)
            values (p_room_id, g.candidate, v_user, p_choice, p_choice = case when r.answer_mode = 'input' then q->>'malId' else q->>'answer' end) on conflict do nothing;
        update public.rooms set revision = revision + 1 where id = p_room_id;
        perform quiz_private.advance_game(p_room_id);
    elsif p_action = 'unavailable' then
        -- Only an unanswered player can report failure; the finite pool bounds replacements
        if exists (select 1 from quiz_private.game_guesses where room_id = p_room_id and position = g.candidate and user_id = v_user) then return false; end if;
        v_next := quiz_private.pick_mal_candidate(p_room_id, g.round_no);
        if v_next is null then
            update quiz_private.games set phase = 'finished' where room_id = p_room_id;
            update public.rooms set status = 'finished', revision = revision + 1 where id = p_room_id;
        else
            v_start := clock_timestamp() + interval '8 seconds';
            update quiz_private.games set candidate = v_next, starts_at = v_start,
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


commit;
