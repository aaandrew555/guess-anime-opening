-- Optional rollback-only smoke test using two existing player profiles
begin;
DO $$
declare
    players uuid[];
    room uuid := gen_random_uuid();
    first_candidate integer;
    second_candidate integer;
    third_candidate integer;
    replacement integer;
    v_now timestamptz := clock_timestamp();
begin
    select array_agg(id) into players from (select id from public.profiles order by id limit 2) p;
    if coalesce(cardinality(players), 0) < 2 then raise exception 'Create two quiz profiles before running this test'; end if;
    insert into public.rooms(id, code, host_id, status, round_count, pool_mode, answer_mode)
        values (room, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), players[1], 'playing', 3, 'personal', 'input');
    insert into public.room_players(room_id, user_id, ready) values (room, players[1], true), (room, players[2], true);
    insert into quiz_private.games(room_id, starts_at, deadline, total, pool_size, slot_owners)
        values (room, v_now, v_now + interval '20 seconds', 3, 4, array[players[1], players[2], players[1]]);
    insert into quiz_private.game_questions(room_id, position, question) values
        (room, 1, jsonb_build_object('seen', to_jsonb(players), 'popular', false)),
        (room, 2, jsonb_build_object('seen', jsonb_build_array(players[1]), 'popular', false)),
        (room, 3, jsonb_build_object('seen', jsonb_build_array(players[1]), 'popular', false)),
        (room, 4, jsonb_build_object('seen', '[]'::jsonb, 'popular', true));
    -- A must not take the only anime available to B while alternatives exist
    first_candidate := quiz_private.pick_mal_candidate(room, 1);
    if first_candidate not in (2, 3) or first_candidate is null then raise exception 'Failed overlap reservation'; end if;
    -- First track fails, so choose a different anime without scoring it
    replacement := quiz_private.pick_mal_candidate(room, 1);
    if replacement is null or replacement not in (2, 3) or replacement = first_candidate then
        -- With one A-only track gone, the matching must still preserve B's only anime
        raise exception 'Failed same-round personal replacement';
    end if;
    update quiz_private.game_questions set scored = true where room_id = room and position = replacement;
    update quiz_private.games set completed = 1 where room_id = room;
    second_candidate := quiz_private.pick_mal_candidate(room, 2);
    if second_candidate is distinct from 1 then raise exception 'Failed small-list allocation'; end if;
    update quiz_private.game_questions set scored = true where room_id = room and position = second_candidate;
    update quiz_private.games set completed = 2 where room_id = room;
    third_candidate := quiz_private.pick_mal_candidate(room, 3);
    if third_candidate is distinct from 4 then raise exception 'Failed popular fallback'; end if;
    if quiz_private.pick_mal_candidate(room, 3) is not null then raise exception 'Repeated an exhausted candidate'; end if;
    if (select scored from quiz_private.game_questions where room_id = room and position = first_candidate) then raise exception 'Failed opening was scored'; end if;
    raise notice 'MAL gameplay smoke test passed: overlap, replacement, small list, fallback, no repetitions';
end $$;
rollback;
