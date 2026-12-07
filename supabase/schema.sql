-- zzunsta: 인스타(피드) 공용 서버. Supabase → SQL Editor 에 통째로 붙여 넣고 Run.
-- 채팅 · 기억 · AI 설정은 여기 안 들어옴 (각자 사이트에 잠긴 채로). 여기는 게시물 · 댓글 · 마음 · 팔로우만.
-- 보는 규칙: 내가 그 사람(어느 계정이든)을 팔로우해서 수락받았으면 그 사람 계정들(본인 + 캐릭터) 게시물이 보임.
-- 캐릭터(ai.py)는 로그인 대신 '캐릭터 키'로 아래 bot_* 함수만 씀 (자기 주인 계정으로만, 주인이 볼 수 있는 것만).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- 표
create table if not exists public.accounts (          -- 계정: 본인(ckey='me') + 캐릭터들
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  ckey text not null default 'me' check (ckey ~ '^[A-Za-z0-9_-]{1,40}$'),
  handle text not null unique check (handle ~ '^[a-z0-9._가-힣]{1,30}$'),
  name text not null default '' check (char_length(name) <= 40),
  bio text not null default '' check (char_length(bio) <= 300),
  category text not null default '' check (char_length(category) <= 40),
  links text not null default '' check (char_length(links) <= 500),
  photo uuid,
  site text not null default '' check (char_length(site) <= 200),
  created_at timestamptz not null default now(),
  unique (owner, ckey)
);

create table if not exists public.follows (
  follower uuid not null references public.accounts(id) on delete cascade,
  followee uuid not null references public.accounts(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'ok')),
  created_at timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
create index if not exists follows_followee on public.follows (followee);

create table if not exists public.images (            -- 사진 (JPEG base64). 프로필 사진은 public
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data text not null check (octet_length(data) <= 1500000),
  public boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account uuid not null references public.accounts(id) on delete cascade,
  text text not null default '' check (char_length(text) <= 2200),
  photo uuid references public.images(id) on delete set null,
  photo_desc text not null default '' check (char_length(photo_desc) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists posts_owner_at on public.posts (owner, created_at desc);

create table if not exists public.likes (
  post uuid not null references public.posts(id) on delete cascade,
  account uuid not null references public.accounts(id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post, account)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post uuid not null references public.posts(id) on delete cascade,
  account uuid not null references public.accounts(id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reply_to uuid references public.comments(id) on delete set null,
  text text not null check (char_length(text) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_post on public.comments (post, created_at);

create table if not exists public.bot_keys (          -- 캐릭터 키 (해시만 저장. 원래 키는 각자 GitHub Secret FEED_BOT_KEY)
  owner uuid primary key references auth.users(id) on delete cascade,
  hash text not null
);

-- ---------------------------------------------------------------- 도우미
create or replace function public.acc_owner(a uuid) returns uuid
language sql stable security definer set search_path = public as $$ select owner from accounts where id = a $$;

create or replace function public.post_owner(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select owner from posts where id = p $$;

-- viewer 가 o 의 게시물을 볼 수 있나: 본인이거나, o 의 어느 계정을 팔로우해서 수락받았거나
create or replace function public.can_see(viewer uuid, o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select viewer = o or exists (
    select 1 from follows f join accounts a on a.id = f.follower join accounts b on b.id = f.followee
    where a.owner = viewer and b.owner = o and f.status = 'ok')
$$;

-- ---------------------------------------------------------------- 접근 규칙 (RLS)
alter table public.accounts enable row level security;
alter table public.follows enable row level security;
alter table public.images enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.bot_keys enable row level security;

drop policy if exists acc_read on public.accounts;
create policy acc_read on public.accounts for select to authenticated using (true);           -- 아이디 검색용 (이름 · 아이디 · 소개만)
drop policy if exists acc_ins on public.accounts;
create policy acc_ins on public.accounts for insert to authenticated with check (owner = auth.uid());
drop policy if exists acc_upd on public.accounts;
create policy acc_upd on public.accounts for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists acc_del on public.accounts;
create policy acc_del on public.accounts for delete to authenticated using (owner = auth.uid());

drop policy if exists fol_read on public.follows;
create policy fol_read on public.follows for select to authenticated using (
  acc_owner(follower) = auth.uid() or acc_owner(followee) = auth.uid()
  or can_see(auth.uid(), acc_owner(follower)) or can_see(auth.uid(), acc_owner(followee)));
drop policy if exists fol_ins on public.follows;
create policy fol_ins on public.follows for insert to authenticated with check (
  acc_owner(follower) = auth.uid() and (status = 'pending' or acc_owner(followee) = auth.uid()));   -- 내 계정끼리는 바로 맞팔
drop policy if exists fol_upd on public.follows;
create policy fol_upd on public.follows for update to authenticated using (acc_owner(followee) = auth.uid()) with check (acc_owner(followee) = auth.uid());   -- 수락
drop policy if exists fol_del on public.follows;
create policy fol_del on public.follows for delete to authenticated using (acc_owner(follower) = auth.uid() or acc_owner(followee) = auth.uid());

drop policy if exists img_read on public.images;
create policy img_read on public.images for select to authenticated using (public or can_see(auth.uid(), owner));
drop policy if exists img_ins on public.images;
create policy img_ins on public.images for insert to authenticated with check (owner = auth.uid());
drop policy if exists img_del on public.images;
create policy img_del on public.images for delete to authenticated using (owner = auth.uid());

drop policy if exists post_read on public.posts;
create policy post_read on public.posts for select to authenticated using (can_see(auth.uid(), owner));
drop policy if exists post_ins on public.posts;
create policy post_ins on public.posts for insert to authenticated with check (owner = auth.uid() and acc_owner(account) = auth.uid());
drop policy if exists post_upd on public.posts;
create policy post_upd on public.posts for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists post_del on public.posts;
create policy post_del on public.posts for delete to authenticated using (owner = auth.uid());

drop policy if exists like_read on public.likes;
create policy like_read on public.likes for select to authenticated using (can_see(auth.uid(), post_owner(post)));
drop policy if exists like_ins on public.likes;
create policy like_ins on public.likes for insert to authenticated with check (
  owner = auth.uid() and acc_owner(account) = auth.uid() and can_see(auth.uid(), post_owner(post)));
drop policy if exists like_del on public.likes;
create policy like_del on public.likes for delete to authenticated using (owner = auth.uid());

drop policy if exists cm_read on public.comments;
create policy cm_read on public.comments for select to authenticated using (can_see(auth.uid(), post_owner(post)));
drop policy if exists cm_ins on public.comments;
create policy cm_ins on public.comments for insert to authenticated with check (
  owner = auth.uid() and acc_owner(account) = auth.uid() and can_see(auth.uid(), post_owner(post)));
drop policy if exists cm_del on public.comments;
create policy cm_del on public.comments for delete to authenticated using (owner = auth.uid() or post_owner(post) = auth.uid());   -- 내 글의 댓글은 지울 수 있음

-- ---------------------------------------------------------------- 캐릭터 키
create or replace function public.set_bot_key(h text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or h !~ '^[0-9a-f]{64}$' then raise exception 'bad'; end if;
  insert into bot_keys (owner, hash) values (auth.uid(), h) on conflict (owner) do update set hash = excluded.hash;
end $$;

create or replace function public.bot_owner(k text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select owner from bot_keys where hash = encode(extensions.digest(k, 'sha256'), 'hex')
$$;

-- 캐릭터가 볼 것: 내 계정들 + 주인이 볼 수 있는 최근 게시물 (댓글 · 마음 포함)
create or replace function public.bot_state(k text, since timestamptz default now() - interval '2 days') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return jsonb_build_object(
    'accounts', (select coalesce(jsonb_agg(to_jsonb(a) - 'owner'), '[]') from accounts a where a.owner = o),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'handle', a.handle, 'name', a.name, 'mine', a.owner = o)), '[]')
               from accounts a where a.owner = o or can_see(o, a.owner)),
    'posts', (select coalesce(jsonb_agg(x order by x->>'created_at'), '[]') from (
      select to_jsonb(p) - 'owner' || jsonb_build_object(
        'mine', p.owner = o,
        'comments', (select coalesce(jsonb_agg(to_jsonb(c) - 'owner' order by c.created_at), '[]') from comments c where c.post = p.id),
        'likes', (select coalesce(jsonb_agg(l.account), '[]') from likes l where l.post = p.id)) as x
      from posts p
      where can_see(o, p.owner) and (p.created_at > since or exists (select 1 from comments c where c.post = p.id and c.created_at > since))
      order by p.created_at desc limit 60) q));
end $$;

-- 캐릭터가 하는 일: [{t:'comment'|'like'|'post', ckey, post, reply_to, text, image, photo_desc}]
create or replace function public.bot_act(k text, acts jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o uuid := bot_owner(k); a jsonb; acc uuid; img uuid; res jsonb := '[]'; nid uuid;
begin
  if o is null then raise exception 'bad key'; end if;
  for a in select * from jsonb_array_elements(acts) loop
    select id into acc from accounts where owner = o and ckey = coalesce(a->>'ckey', 'ai');
    if acc is null then res := res || jsonb_build_array('no account'); continue; end if;
    if a->>'t' = 'post' then
      img := null;
      if coalesce(a->>'image', '') <> '' then insert into images (owner, data) values (o, a->>'image') returning id into img; end if;
      insert into posts (owner, account, text, photo, photo_desc) values (o, acc, coalesce(a->>'text', ''), img, coalesce(a->>'photo_desc', '')) returning id into nid;
    elsif not can_see(o, post_owner((a->>'post')::uuid)) then res := res || jsonb_build_array('cannot see'); continue;
    elsif a->>'t' = 'like' then
      insert into likes (post, account, owner) values ((a->>'post')::uuid, acc, o) on conflict do nothing; nid := null;
    elsif a->>'t' = 'comment' then
      insert into comments (post, account, owner, reply_to, text)
      values ((a->>'post')::uuid, acc, o, nullif(a->>'reply_to', '')::uuid, a->>'text') returning id into nid;
    end if;
    res := res || jsonb_build_array(nid);
  end loop;
  return res;
end $$;

revoke all on function public.bot_state(text, timestamptz) from public;
revoke all on function public.bot_act(text, jsonb) from public;
grant execute on function public.bot_state(text, timestamptz) to anon, authenticated;
grant execute on function public.bot_act(text, jsonb) to anon, authenticated;
revoke all on function public.bot_owner(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 실시간 (알림 바로 오게)
do $$ begin
  alter publication supabase_realtime add table public.follows, public.comments, public.likes, public.posts;
exception when others then null; end $$;
