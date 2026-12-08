-- Create the profile table if the previous setup has not been run
create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    username text not null unique,
    created_at timestamptz not null default now(),
    constraint username_length check (char_length(username) between 3 and 24)
);

-- Restrict player profile access with row level security
alter table public.profiles enable row level security;

drop policy if exists "Players can view profiles" on public.profiles;
create policy "Players can view profiles"
on public.profiles for select to authenticated using (true);

drop policy if exists "Players can create own profile" on public.profiles;
create policy "Players can create own profile"
on public.profiles for insert to authenticated with check (auth.uid() = id);

drop policy if exists "Players can update own profile" on public.profiles;
create policy "Players can update own profile"
on public.profiles for update to authenticated
using (auth.uid() = id) with check (auth.uid() = id);

grant select, insert, update on public.profiles to authenticated;
