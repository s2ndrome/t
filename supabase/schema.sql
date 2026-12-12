-- zzunsta: 인스타(피드) 공용 서버. Supabase → SQL Editor 에 통째로 붙여 넣고 Run. (여러 번 돌려도 괜찮음: 이미 있는 건 그대로 두고 바뀐 것만)
-- 채팅 · 기억 · AI 설정은 여기 안 들어옴 (각자 사이트에 잠긴 채로). 여기는 게시물 · 댓글 · 마음 · 팔로우 · 디엠만.
-- 보는 규칙: 내가 그 사람(어느 계정이든)을 팔로우해서 수락받았으면 그 사람 계정들(본인 + 캐릭터) 게시물이 보임. 디엠은 한쪽이라도 수락된 사이끼리.
-- 앱은 로그인해서 zz_* 함수로, 캐릭터(ai.py)는 로그인 대신 캐릭터 키로 bot_* 함수로 (자기 주인 계정으로만, 주인이 볼 수 있는 것만).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- 연동: 로그인 방법이 달라도(깃허브 · 카카오 · 이메일) 한 사람으로
-- alt 로 로그인하면 main 으로 취급. 연동 코드로 묶음 (zz_link_code → 다른 앱에서 zz_link_use)
create table if not exists public.owner_links (
  alt uuid primary key references auth.users(id) on delete cascade,
  main uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now()
);
alter table public.owner_links enable row level security;
create or replace function public._me() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select main from owner_links where alt = auth.uid()), auth.uid())
$$;

-- ---------------------------------------------------------------- 표
create table if not exists public.accounts (          -- 계정: 본인(ckey='me') + 캐릭터들
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default _me() references auth.users(id) on delete cascade,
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
  owner uuid not null default _me() references auth.users(id) on delete cascade,
  data text not null check (octet_length(data) <= 1500000),
  public boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default _me() references auth.users(id) on delete cascade,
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
  owner uuid not null default _me() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post, account)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post uuid not null references public.posts(id) on delete cascade,
  account uuid not null references public.accounts(id) on delete cascade,
  owner uuid not null default _me() references auth.users(id) on delete cascade,
  reply_to uuid references public.comments(id) on delete set null,
  text text not null check (char_length(text) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_post on public.comments (post, created_at);
create table if not exists public.comment_likes (     -- 댓글 마음
  comment uuid not null references public.comments(id) on delete cascade,
  account uuid not null references public.accounts(id) on delete cascade,
  owner uuid not null default _me() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment, account)
);
alter table public.comment_likes enable row level security;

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

-- 비공개 계정: 그 계정 글은 서로 맞팔(양쪽 다 수락)인 사람만
alter table public.accounts add column if not exists private boolean not null default false;
create or replace function public.post_vis(viewer uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.owner = viewer or (can_see(viewer, p.owner) and (not a.private or can_see(p.owner, viewer)))
    from posts p join accounts a on a.id = p.account where p.id = pid), false)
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
create policy acc_ins on public.accounts for insert to authenticated with check (owner = _me());
drop policy if exists acc_upd on public.accounts;
create policy acc_upd on public.accounts for update to authenticated using (owner = _me()) with check (owner = _me());
drop policy if exists acc_del on public.accounts;
create policy acc_del on public.accounts for delete to authenticated using (owner = _me());

drop policy if exists fol_read on public.follows;
create policy fol_read on public.follows for select to authenticated using (
  acc_owner(follower) = _me() or acc_owner(followee) = _me()
  or can_see(_me(), acc_owner(follower)) or can_see(_me(), acc_owner(followee)));
drop policy if exists fol_ins on public.follows;
create policy fol_ins on public.follows for insert to authenticated with check (
  acc_owner(follower) = _me() and (status = 'pending' or acc_owner(followee) = _me()));   -- 내 계정끼리는 바로 맞팔
drop policy if exists fol_upd on public.follows;
create policy fol_upd on public.follows for update to authenticated using (acc_owner(followee) = _me()) with check (acc_owner(followee) = _me());   -- 수락
drop policy if exists fol_del on public.follows;
create policy fol_del on public.follows for delete to authenticated using (acc_owner(follower) = _me() or acc_owner(followee) = _me());

drop policy if exists img_read on public.images;
create policy img_read on public.images for select to authenticated using (public or can_see(_me(), owner));
drop policy if exists img_ins on public.images;
create policy img_ins on public.images for insert to authenticated with check (owner = _me());
drop policy if exists img_del on public.images;
create policy img_del on public.images for delete to authenticated using (owner = _me());

drop policy if exists post_read on public.posts;
create policy post_read on public.posts for select to authenticated using (post_vis(_me(), id));
drop policy if exists post_ins on public.posts;
create policy post_ins on public.posts for insert to authenticated with check (owner = _me() and acc_owner(account) = _me());
drop policy if exists post_upd on public.posts;
create policy post_upd on public.posts for update to authenticated using (owner = _me()) with check (owner = _me());
drop policy if exists post_del on public.posts;
create policy post_del on public.posts for delete to authenticated using (owner = _me());

drop policy if exists like_read on public.likes;
create policy like_read on public.likes for select to authenticated using (post_vis(_me(), post));
drop policy if exists like_ins on public.likes;
create policy like_ins on public.likes for insert to authenticated with check (
  owner = _me() and acc_owner(account) = _me() and post_vis(_me(), post));
drop policy if exists like_del on public.likes;
create policy like_del on public.likes for delete to authenticated using (owner = _me());

drop policy if exists cm_read on public.comments;
create policy cm_read on public.comments for select to authenticated using (post_vis(_me(), post));
drop policy if exists cm_ins on public.comments;
create policy cm_ins on public.comments for insert to authenticated with check (
  owner = _me() and acc_owner(account) = _me() and post_vis(_me(), post));
drop policy if exists cm_del on public.comments;
create policy cm_del on public.comments for delete to authenticated using (owner = _me() or post_owner(post) = _me());   -- 내 글의 댓글은 지울 수 있음

-- ---------------------------------------------------------------- v2: 앱 · 캐릭터가 같은 함수로 읽고 씀 (local id 로 두 번 올려도 한 번만)
alter table public.posts add column if not exists lid text;
alter table public.comments add column if not exists lid text;
create unique index if not exists posts_lid on public.posts (owner, lid);
create unique index if not exists comments_lid on public.comments (owner, lid);

create table if not exists public.dms (               -- 디엠: 계정 ↔ 계정 (유저 · 캐릭터 상관없이)
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,   -- 보낸 계정의 주인
  from_acc uuid not null references public.accounts(id) on delete cascade,
  to_acc uuid not null references public.accounts(id) on delete cascade,
  text text not null default '' check (char_length(text) <= 2000),
  image uuid references public.images(id) on delete set null,
  bot boolean not null default false,                 -- 캐릭터(ai)가 보낸 것
  lid text,
  created_at timestamptz not null default now(),
  check (from_acc <> to_acc)
);
create index if not exists dms_to on public.dms (to_acc, created_at);
create index if not exists dms_from on public.dms (from_acc, created_at);
create unique index if not exists dms_lid on public.dms (owner, lid);
alter table public.dms enable row level security;      -- 직접 접근 없음 (아래 함수로만)
create table if not exists public.dm_reads (           -- 디엠 읽음 (내 계정 me 가 other 와의 대화를 at 까지 읽음) — zzunsta · t · cotalk · 기기 모두 같이
  me uuid not null references public.accounts(id) on delete cascade,
  other uuid not null references public.accounts(id) on delete cascade,
  at timestamptz not null,
  primary key (me, other)
);
alter table public.dm_reads enable row level security;

create table if not exists public.bot_keys2 (
  hash text primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  site text not null default '' check (site ~ '^[a-z0-9]{0,12}$'),
  unique (owner, site)
);
alter table public.bot_keys2 enable row level security;
drop function if exists public.set_bot_key(text);
create or replace function public.set_bot_key(h text, site text default '') returns void
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if _me() is null or h !~ '^[0-9a-f]{64}$' then raise exception 'bad'; end if;
  insert into bot_keys2 (hash, owner, site) values (h, _me(), set_bot_key.site) on conflict (owner, site) do update set hash = excluded.hash;
end $$;
create or replace function public.bot_owner(k text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select owner from bot_keys2 where hash = encode(extensions.digest(k, 'sha256'), 'hex')
$$;

create or replace function public.hexid(u uuid) returns text language sql immutable as $$ select replace(u::text, '-', '') $$;

create or replace function public._ts(v text) returns timestamptz
language plpgsql stable as $$
begin
  if v is null or v = '' then return now(); end if;
  return least(v::timestamptz, now() + interval '5 minutes');
exception when others then return now();
end $$;

-- o 와 상관있는 다른 사람들: 서로 볼 수 있거나 요청이 오간 사람
create or replace function public._rel(o uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct x from (
    select b.owner x from follows f join accounts a on a.id = f.follower join accounts b on b.id = f.followee where a.owner = o
    union select a.owner from follows f join accounts a on a.id = f.follower join accounts b on b.id = f.followee where b.owner = o
    union select b.owner from dms d join accounts a on a.id = d.from_acc join accounts b on b.id = d.to_acc where a.owner = o
    union select a.owner from dms d join accounts a on a.id = d.from_acc join accounts b on b.id = d.to_acc where b.owner = o
  ) q where x <> o
$$;

create or replace function public._state(o uuid, since timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r uuid[]; acc_ids uuid[]; res jsonb;
begin
  select coalesce(array_agg(x), '{}') into r from _rel(o) x;
  select coalesce(array_agg(id), '{}') into acc_ids from accounts where owner = o;
  with fol as (
    select f.follower, f.followee, f.status, f.created_at from follows f
    where acc_owner(f.follower) = any(r || o) or acc_owner(f.followee) = any(r || o)
    order by f.created_at desc limit 1500),
  dm as (
    select d.id, d.from_acc, d.to_acc, d.text, d.tr, d.image, d.bot, d.lid, d.owner = o as mine, d.created_at from dms d
    where d.from_acc = any(acc_ids) or d.to_acc = any(acc_ids)
    order by d.created_at desc limit 400),
  ps as (
    select p.* from posts p where post_vis(o, p.id)
      and p.id in (                                  -- 최신 150개 + 내 게시물 전부(300까지) + 계정마다 최근 12개 (오래된 내 글 · 프로필이 안 비게)
        (select x.id from posts x where post_vis(o, x.id)
           and (x.created_at > since or exists (select 1 from comments c where c.post = x.id and c.created_at > since))
         order by x.created_at desc limit 150)
        union (select x.id from posts x where x.owner = o order by x.created_at desc limit 300)
        union (select z.id from (select x.id, row_number() over (partition by x.account order by x.created_at desc) rn from posts x) z where z.rn <= 12))
    order by p.created_at desc limit 700),
  ppl as (
    select a.* from accounts a where a.owner <> o and (a.owner = any(r)
      or a.id in (select follower from fol union select followee from fol union select from_acc from dm union select to_acc from dm
                  union select c.account from comments c where c.post in (select id from ps) union select l.account from likes l where l.post in (select id from ps))))
  select jsonb_build_object(
    'me', hexid(o),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'ckey', a.ckey, 'handle', a.handle, 'name', a.name, 'bio', a.bio,
                  'category', a.category, 'links', a.links, 'photo', a.photo, 'site', a.site, 'private', a.private)), '[]') from accounts a where a.owner = o),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'fid', hexid(a.owner), 'ckey', a.ckey, 'handle', a.handle, 'name', a.name,
                  'bio', a.bio, 'category', a.category, 'links', a.links, 'photo', a.photo, 'site', a.site, 'private', a.private,
                  'see', can_see(o, a.owner), 'seesme', can_see(a.owner, o))), '[]') from ppl a),
    'follows', (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from fol f),
    'fc', (select coalesce(jsonb_object_agg(x.id, jsonb_build_array(                -- 계정마다 [팔로워 수, 팔로잉 수] (서버 기준, 모든 사이트 같은 숫자)
             (select count(*) from follows f where f.followee = x.id and f.status = 'ok'),
             (select count(*) from follows f where f.follower = x.id and f.status = 'ok'))), '{}')
           from (select id from accounts where owner = o union select id from ppl) x),
    'posts', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'fid', hexid(p.owner), 'mine', p.owner = o, 'lid', p.lid, 'account', p.account,
                  'text', p.text, 'tr', p.tr, 'photo', p.photo, 'photo_desc', p.photo_desc, 'at', p.created_at,
                  'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'lid', c.lid, 'fid', hexid(c.owner), 'mine', c.owner = o, 'account', c.account,
                                 'reply_to', c.reply_to, 'text', c.text, 'tr', c.tr, 'at', c.created_at,
                                 'likes', (select coalesce(jsonb_agg(cl.account), '[]') from comment_likes cl where cl.comment = c.id)) order by c.created_at), '[]') from comments c where c.post = p.id),
                  'likes', (select coalesce(jsonb_agg(jsonb_build_object('account', l.account, 'fid', hexid(l.owner), 'mine', l.owner = o)), '[]') from likes l where l.post = p.id))
                  order by p.created_at), '[]') from ps p),
    'my', jsonb_build_object(
      'posts', (select coalesce(jsonb_agg(p.lid), '[]') from posts p where p.owner = o and p.lid is not null and p.created_at > now() - interval '120 days'),
      'nophoto', (select coalesce(jsonb_agg(p.lid), '[]') from posts p where p.owner = o and p.lid is not null and p.photo is null and p.created_at > now() - interval '120 days'),
      'comments', (select coalesce(jsonb_agg(c.lid), '[]') from comments c where c.owner = o and c.lid is not null and c.created_at > now() - interval '120 days'),
      'likes', (select coalesce(jsonb_agg(jsonb_build_array(case when p.owner = o then coalesce(p.lid, p.id::text) else p.id::text end, a.ckey, p.owner = o)), '[]') from likes l join posts p on p.id = l.post join accounts a on a.id = l.account
                where l.owner = o and l.created_at > now() - interval '120 days'),
      'dms', (select coalesce(jsonb_agg(d.lid), '[]') from dms d where d.owner = o and d.lid is not null and d.created_at > now() - interval '30 days')),
    'dms', (select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at), '[]') from dm d),
    'dm_reads', (select coalesce(jsonb_object_agg(r.me::text || ':' || r.other::text, r.at), '{}') from dm_reads r where r.me = any(acc_ids))
  ) into res;
  return res;
end $$;

create or replace function public._post_id(o uuid, a jsonb) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  if coalesce(a->>'post', '') ~ '^[0-9a-f-]{36}$' then return (a->>'post')::uuid; end if;
  select id into v from posts where owner = o and lid = coalesce(a->>'post_lid', a->>'post'); return v;
end $$;

-- 답글이 가리키는 댓글이 아직 서버에 없을 때를 위해 원래 값(lid)을 남겨 둠 → 그 댓글이 올라오면 이어 줌
alter table public.comments add column if not exists reply_lid text;
create or replace function public._cm_id(o uuid, v text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare x uuid;
begin
  if coalesce(v, '') = '' then return null; end if;
  if v ~ '^[0-9a-f-]{36}$' then select id into x from comments where id = v::uuid; if x is not null then return x; end if; end if;
  select id into x from comments where owner = o and lid = v;
  if x is null then select id into x from comments where lid = v order by created_at limit 1; end if;   -- 친구 댓글에 단 답글
  return x;
end $$;

create or replace function public._img(o uuid, data text, pub boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if coalesce(data, '') = '' then return null; end if;
  insert into images (owner, data, public) values (o, data, pub) returning id into v; return v;
end $$;

-- 번역: 외국어로 쓴 글 · 댓글 · 디엠 밑에 보일 한국어 (없으면 빈칸)
alter table public.posts add column if not exists tr text not null default '';
alter table public.comments add column if not exists tr text not null default '';
alter table public.dms add column if not exists tr text not null default '';

-- 하는 일 목록: [{t, ckey, ...}] → 결과 목록 (id 또는 오류 글자)
-- 사람끼리 이어지면 (누가 누구를 팔로우하든) 두 사람의 모든 계정 · 캐릭터가 서로 맞팔
create or replace function public._mesh(o uuid, p uuid) returns void
language sql security definer set search_path = public as $$
  insert into follows (follower, followee, status)
  select a.id, b.id, 'ok' from accounts a join accounts b on (a.owner = o and b.owner = p) or (a.owner = p and b.owner = o)
  where o is not null and p is not null and o <> p
  on conflict (follower, followee) do update set status = 'ok'
$$;
revoke all on function public._mesh(uuid, uuid) from public, anon, authenticated;
create or replace function public._act(o uuid, acts jsonb, bot boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb; t text; acc uuid; tgt uuid; pid uuid; nid uuid; img uuid; old uuid; res jsonb := '[]'; tow uuid;
begin
  if o is null then raise exception 'login'; end if;
  if jsonb_typeof(acts) <> 'array' or jsonb_array_length(acts) > 200 then raise exception 'bad acts'; end if;
  for a in select * from jsonb_array_elements(acts) loop
    begin
      t := a->>'t'; nid := null;
      if bot and t not in ('post', 'post_img', 'comment', 'like', 'clike', 'dm') then raise exception 'not for bot'; end if;
      if t = 'acc' then
        -- zzunsta 에서 새로 만드는 계정: 1인당 내 계정(zu-me) 1개 + 캐릭터(zu-ai) 1개.
        -- 내 AI 키를 등록했거나 관리자면 내 계정(zu-me_2 …) · 캐릭터(zu-ai2 …)를 제한 없이
        if (a->>'ckey') like 'zu-%' and (a->>'ckey') !~ '^zu-(me(_[0-9]{1,4})?|ai[0-9]{0,4})$' then raise exception 'zu one each'; end if;
        if (a->>'ckey') ~ '^zu-(me_[0-9]+|ai[0-9]+)$' and not exists (select 1 from accounts where owner = o and ckey = a->>'ckey')
           and not (exists (select 1 from zu_keys where owner = o) or exists (select 1 from zu_admins where uid = o)) then raise exception 'zu one each'; end if;
        insert into accounts (owner, ckey, handle, name, bio, category, links, site, private)
        values (o, a->>'ckey', lower(a->>'handle'), coalesce(a->>'name', ''), coalesce(a->>'bio', ''), coalesce(a->>'category', ''), coalesce(a->>'links', ''), coalesce(a->>'site', ''),
                coalesce((a->>'private')::boolean, false))
        on conflict (owner, ckey) do update set handle = excluded.handle, name = excluded.name, bio = excluded.bio, category = excluded.category,
          private = case when a ? 'private' then excluded.private else accounts.private end,
          links = excluded.links, site = case when excluded.site = '' then accounts.site else excluded.site end
        returning id into nid;
        if not exists (select 1 from follows where follower = nid or followee = nid) then     -- 새 계정: 이미 이어진 사람들과 바로 맞팔
          perform _mesh(o, q.p) from (select distinct b.owner p from follows f join accounts a on a.id in (f.follower, f.followee) and a.owner = o
                                       join accounts b on b.id in (f.follower, f.followee) and b.owner <> o) q;
        end if;
        if a ? 'photo_data' then
          select photo into old from accounts where id = nid;
          img := _img(o, a->>'photo_data', true);
          update accounts set photo = img where id = nid;
          if old is not null then delete from images where id = old and owner = o; end if;
        end if;
        res := res || jsonb_build_array(nid); continue;
      elsif t = 'acc_del' then
        delete from accounts where owner = o and ckey = a->>'ckey'; res := res || jsonb_build_array('ok'); continue;
      end if;
      select id into acc from accounts where owner = o and ckey = coalesce(a->>'ckey', 'me');
      if acc is null and t not in ('del_post', 'del_comment', 'accept', 'decline', 'del_dm', 'dm_read') then raise exception 'no account'; end if;
      if t = 'post' then
        select id into nid from posts where owner = o and lid = a->>'lid';
        if nid is null then
          img := _img(o, a->>'image', false);
          insert into posts (owner, account, text, photo, photo_desc, created_at, lid, tr)
          values (o, acc, coalesce(a->>'text', ''), img, left(coalesce(a->>'photo_desc', ''), 300), _ts(a->>'at'), a->>'lid', left(coalesce(a->>'tr', ''), 3000)) returning id into nid;
        end if;
      elsif t = 'post_img' then      -- 사진 없이 올라간 내 게시물에 사진 붙이기 (이미 있으면 그대로)
        select id into nid from posts where owner = o and lid = a->>'lid' and photo is null;
        if nid is not null and coalesce(a->>'image', '') <> '' then
          img := _img(o, a->>'image', false);
          update posts set photo = img where id = nid;
        end if;
      elsif t = 'edit' then
        update posts set text = coalesce(a->>'text', ''), tr = left(coalesce(a->>'tr', ''), 3000) where owner = o and (lid = a->>'lid' or id::text = a->>'lid') returning id into nid;
      elsif t = 'del_post' then
        delete from posts where owner = o and (lid = a->>'lid' or id::text = a->>'lid') returning id into nid;
      elsif t in ('comment', 'like', 'unlike') then
        pid := _post_id(o, a);
        if pid is null or not post_vis(o, pid) then raise exception 'cannot see'; end if;
        if t = 'comment' then
          select id into nid from comments where owner = o and lid = a->>'lid';
          if nid is null then                                -- 같은 계정이 같은 글에 같은 말을 3분 안에 또 → 새로 안 만듦 (두 번 눌림 · 두 번 보냄)
            select id into nid from comments where post = pid and account = acc and text = left(a->>'text', 1000)
              and abs(extract(epoch from created_at - _ts(a->>'at'))) < 180 order by created_at limit 1;
          end if;
          if nid is null then
            insert into comments (post, account, owner, reply_to, text, created_at, lid, tr, reply_lid)
            values (pid, acc, o, _cm_id(o, a->>'reply_to'), left(a->>'text', 1000), _ts(a->>'at'), a->>'lid', left(coalesce(a->>'tr', ''), 3000), nullif(a->>'reply_to', '')) returning id into nid;
          elsif coalesce(a->>'reply_to', '') <> '' then     -- 이미 있는 답글: 끊긴 답글 연결만 다시
            update comments set reply_lid = coalesce(reply_lid, a->>'reply_to'), reply_to = coalesce(reply_to, _cm_id(o, a->>'reply_to')) where id = nid;
          end if;
          if coalesce(a->>'lid', '') <> '' then              -- 이 댓글을 기다리던 답글들 이어 주기
            update comments set reply_to = nid where post = pid and reply_to is null and reply_lid = a->>'lid' and id <> nid;
          end if;
        elsif t = 'like' then
          insert into likes (post, account, owner, created_at) values (pid, acc, o, _ts(a->>'at')) on conflict do nothing; nid := pid;
        else
          delete from likes where post = pid and account = acc; nid := pid;
        end if;
      elsif t in ('clike', 'cunlike') then                 -- 댓글 마음 / 취소
        nid := _cm_id(o, a->>'cid');
        if nid is null then raise exception 'no comment'; end if;
        if not post_vis(o, (select post from comments where id = nid)) then raise exception 'cannot see'; end if;
        if t = 'clike' then insert into comment_likes (comment, account, owner) values (nid, acc, o) on conflict do nothing;
        else delete from comment_likes where comment = nid and account = acc; end if;
      elsif t = 'del_comment' then
        delete from comments where (owner = o or post_owner(post) = o) and id = _cm_id(o, a->>'lid') returning id into nid;
      elsif t = 'follow' then
        tgt := (a->>'to')::uuid; tow := acc_owner(tgt);
        if tow is null then raise exception 'no such account'; end if;
        -- 맞팔: 상대(그 계정)가 내 계정에 보낸 요청이 있으면 팔로우 = 그 요청 수락
        update follows set status = 'ok' where follower = tgt and followee = acc and status = 'pending';
        insert into follows (follower, followee, status)
        values (acc, tgt, case when tow = o or can_see(o, tow) or exists (select 1 from follows where follower = tgt and followee = acc and status = 'ok') then 'ok' else 'pending' end)
        on conflict (follower, followee) do update set status = case when follows.status = 'ok' then 'ok' else excluded.status end;
        if tow <> o then perform _mesh(o, tow); end if;        -- 사람끼리 이어짐 → 두 사람 계정 · 캐릭터 전부 맞팔
        nid := tgt;
      elsif t = 'unfollow' then
        delete from follows where followee = (a->>'to')::uuid and follower in (select id from accounts where owner = o)
          and (a->>'ckey' is null or follower = acc);
        nid := (a->>'to')::uuid;
      elsif t = 'accept' then          -- 요청 수락 = 서로 팔로우 (내 계정 → 상대 계정도 바로 ok)
        tgt := (a->>'from')::uuid;      -- 같은 사람이 내 계정 여러 개에 요청했으면: 'to' 가 있으면 그 계정만, 없으면 전부
        with u as (update follows set status = 'ok' where follower = tgt and followee in (select id from accounts where owner = o)
                     and (a->>'to' is null or followee = (a->>'to')::uuid) returning followee),
             i as (insert into follows (follower, followee, status) select followee, tgt, 'ok' from u
                     on conflict (follower, followee) do update set status = 'ok' returning follower)
        select min(follower::text)::uuid into acc from i;
        if acc is null and not exists (select 1 from follows where follower = tgt and status = 'ok' and followee in (select id from accounts where owner = o)) then
          raise exception 'no request';     -- 이미 수락된 요청이면 (두 번 누름 · 화면이 늦게 바뀜) 오류 없이 넘어감
        end if;
        perform _mesh(o, acc_owner(tgt));
        nid := tgt;
      elsif t = 'decline' then
        delete from follows where follower = (a->>'from')::uuid and followee in (select id from accounts where owner = o) and status = 'pending'
          and (a->>'to' is null or followee = (a->>'to')::uuid);
        nid := (a->>'from')::uuid;
      elsif t = 'dm' then
        tgt := (a->>'to')::uuid; tow := acc_owner(tgt);
        if tow is null or not (tow = o or can_see(o, tow) or can_see(tow, o)) then raise exception 'cannot dm'; end if;
        select id into nid from dms where owner = o and lid = a->>'lid';
        if nid is null then
          img := _img(o, a->>'image', false);
          insert into dms (owner, from_acc, to_acc, text, image, bot, lid, created_at, tr)
          values (o, acc, tgt, left(coalesce(a->>'text', ''), 2000), img, bot, a->>'lid', _ts(a->>'at'), left(coalesce(a->>'tr', ''), 3000)) returning id into nid;
        end if;
      elsif t = 'dm_read' then        -- 디엠 읽음 표시 (내 계정만)
        insert into dm_reads (me, other, at) select x.id, (a->>'to')::uuid, _ts(a->>'at') from accounts x where x.id = (a->>'me')::uuid and x.owner = o
        on conflict (me, other) do update set at = greatest(dm_reads.at, excluded.at) returning me into nid;
      elsif t = 'del_dm' then
        delete from dms where owner = o and (id::text = a->>'lid' or lid = a->>'lid') returning id into nid;
      else
        raise exception 'unknown';
      end if;
      res := res || jsonb_build_array(nid);
    exception when others then
      res := res || jsonb_build_array(jsonb_build_object('error', case when sqlerrm like '%accounts_handle_key%' then 'handle taken' else sqlerrm end));
    end;
  end loop;
  return res;
end $$;

-- 사진: 볼 수 있는 것만 (공개 프로필 사진 · 내 것 · 나를 수락한 사람 것 · 나에게 온 디엠 사진)
create or replace function public._imgs(o uuid, ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(i.id, i.data), '{}') from images i
  where i.id = any(ids[1:30]) and (i.public or i.owner = o or can_see(o, i.owner)
    or exists (select 1 from dms d join accounts a on a.id = d.to_acc where d.image = i.id and a.owner = o))
$$;

-- 로그인한 사람용
create or replace function public.zz_state(since timestamptz default null) returns jsonb
language sql stable security definer set search_path = public as $$ select _state(_me(), coalesce(since, now() - interval '30 days')) $$;
create or replace function public.zz_act(acts jsonb) returns jsonb
language sql security definer set search_path = public as $$ select _act(_me(), acts, false) $$;
create or replace function public.zz_img(ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$ select _imgs(_me(), ids) $$;
create or replace function public.zz_search(q text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'fid', hexid(a.owner), 'ckey', a.ckey, 'handle', a.handle, 'name', a.name, 'bio', a.bio, 'photo', a.photo, 'private', a.private,
    'mine', a.owner = _me(), 'see', can_see(_me(), a.owner))), '[]')
  from (select * from accounts where _me() is not null and length(trim(q)) > 0
        and (handle like lower(trim(q)) || '%' or name ilike '%' || trim(q) || '%') order by (handle = lower(trim(q))) desc, handle limit 20) a
$$;

-- 캐릭터용 (키로)
create or replace function public.bot_state(k text, since timestamptz default now() - interval '2 days') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return _state(o, since);
end $$;
create or replace function public.bot_act(k text, acts jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return _act(o, acts, true);
end $$;
create or replace function public.bot_img(k text, ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return _imgs(o, ids);
end $$;

revoke all on function public._rel(uuid), public._state(uuid, timestamptz), public._act(uuid, jsonb, boolean), public._imgs(uuid, uuid[]),
  public._post_id(uuid, jsonb), public._cm_id(uuid, text), public._img(uuid, text, boolean), public.bot_owner(text) from public, anon, authenticated;
revoke all on function public.zz_state(timestamptz), public.zz_act(jsonb), public.zz_img(uuid[]), public.zz_search(text) from public, anon;
grant execute on function public.zz_state(timestamptz), public.zz_act(jsonb), public.zz_img(uuid[]), public.zz_search(text) to authenticated;
revoke all on function public.bot_state(text, timestamptz), public.bot_act(text, jsonb), public.bot_img(text, uuid[]) from public;
grant execute on function public.bot_state(text, timestamptz), public.bot_act(text, jsonb), public.bot_img(text, uuid[]) to anon, authenticated;
revoke all on function public.set_bot_key(text, text) from public, anon;
grant execute on function public.set_bot_key(text, text) to authenticated;
-- ---------------------------------------------------------------- zzunsta 캐릭터 AI
-- 운영자 키(GitHub Secret)로 도는 일꾼이 사람마다 하루 한도 안에서 답장 · 댓글 답글 · 게시물을 함
-- 관리자 (제보함 · 공용 세계관). 아무도 없을 때 처음 한 사람만 스스로 등록할 수 있음
create table if not exists public.zu_admins (uid uuid primary key references auth.users(id) on delete cascade);
alter table public.zu_admins enable row level security;
-- 공용 세계관: 관리자만 씀 · 캐릭터 주인이 '쓰기'를 켜면 캐릭터가 이 세계관 안에서 움직임
create table if not exists public.zu_world (
  id int primary key default 1 check (id = 1),
  text text not null default '' check (char_length(text) <= 20000),
  updated_at timestamptz not null default now()
);
alter table public.zu_world enable row level security;
create table if not exists public.zu_worlds (            -- 공용 세계관 여러 개 (관리자만 만들고 고침)
  id bigserial primary key,
  name text not null check (char_length(name) between 1 and 40),
  text text not null default '' check (char_length(text) <= 20000),
  updated_at timestamptz not null default now()
);
alter table public.zu_worlds enable row level security;
insert into public.zu_worlds (name, text) select '기본 세계관', w.text from public.zu_world w
  where length(w.text) > 0 and not exists (select 1 from public.zu_worlds);

create table if not exists public.zu_chars (
  account uuid primary key references public.accounts(id) on delete cascade,
  owner uuid not null references auth.users(id) on delete cascade,
  persona text not null default '' check (char_length(persona) <= 20000),
  auto_post boolean not null default true,
  auto_reply boolean not null default true,
  auto_img boolean not null default false,
  use_world boolean not null default false,
  last_post timestamptz,
  seen timestamptz not null default now(),          -- 여기까지 온 디엠 · 댓글은 봤음
  updated_at timestamptz not null default now()
);
alter table public.zu_chars enable row level security;
alter table public.zu_chars drop constraint if exists zu_chars_persona_check;       -- 성격 · 말투 · 설정 글자 수 늘림
alter table public.zu_chars add constraint zu_chars_persona_check check (char_length(persona) <= 20000);
alter table public.zu_chars add column if not exists use_world boolean not null default false;
alter table public.zu_chars add column if not exists world_id bigint references public.zu_worlds(id) on delete set null;
alter table public.zu_chars add column if not exists look text not null default '' check (char_length(look) <= 2000);   -- AI 사진용 고정 외형
alter table public.zu_chars add column if not exists relations text not null default '' check (char_length(relations) <= 3000);   -- 다른 계정과의 관계 (@아이디)
alter table public.zu_chars add column if not exists model text not null default '' check (char_length(model) <= 80);           -- 내 키로 쓸 글 모델
alter table public.zu_chars add column if not exists img_model text not null default '' check (char_length(img_model) <= 80);   -- 내 키로 쓸 사진 모델
-- 지금 게시물 부탁하기: 다음 일꾼 차례에 바로 올림 (한도 안에서)
alter table public.zu_chars add column if not exists ask_at timestamptz;
alter table public.zu_chars add column if not exists partner uuid references public.accounts(id) on delete set null;   -- 이 캐릭터의 짝 (내 유저 계정 중 하나)
alter table public.zu_chars add column if not exists solo boolean not null default false;   -- 짝 없이 혼자 (내 유저 계정도 주인 대우 안 함)
alter table public.zu_chars add column if not exists cm_rate int not null default 2 check (cm_rate between 0 and 3);   -- 댓글 빈도: 0 안 함 · 1 가끔 · 2 보통 · 3 자주
alter table public.zu_chars add column if not exists ask_post text not null default '' check (char_length(ask_post) <= 300);
alter table public.zu_chars add column if not exists ask_img boolean not null default false;
alter table public.zu_chars add column if not exists look_refs uuid[] not null default '{}';   -- 외형 참고 사진 (최대 3장, images.id)
alter table public.zu_chars add column if not exists ask_res text not null default '';
alter table public.zu_chars add column if not exists ask_done timestamptz;

-- 내 Google AI 키: 저장만 되고 브라우저로는 절대 다시 안 나감 (일꾼만 읽음)
create table if not exists public.zu_keys (
  owner uuid primary key references auth.users(id) on delete cascade,
  key text not null check (char_length(key) between 20 and 200),
  updated_at timestamptz not null default now()
);
alter table public.zu_keys drop constraint if exists zu_keys_key_check;
alter table public.zu_keys add constraint zu_keys_key_check check (char_length(key) between 20 and 8000);   -- 새 모양 키 (AQ.…) · 버텍스 서비스 계정 JSON 도
alter table public.zu_keys enable row level security;
revoke all on public.zu_keys from anon, authenticated;
-- 고른 모델 (로그인한 사람 단위 → 내 모든 캐릭터에 같이 적용). 내 키가 있거나 관리자일 때만 씀
create table if not exists public.zu_ai_pref (
  owner uuid primary key references auth.users(id) on delete cascade,
  model text not null default '' check (char_length(model) <= 80),
  img_model text not null default '' check (char_length(img_model) <= 80),
  updated_at timestamptz not null default now()
);
alter table public.zu_ai_pref enable row level security;
revoke all on public.zu_ai_pref from anon, authenticated;
create or replace function public.zu_key_set(k text) returns boolean
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if _me() is null then raise exception 'login'; end if;
  if coalesce(k, '') = '' then delete from zu_keys where owner = _me(); return false; end if;
  k := btrim(k);
  if left(k, 1) = '{' then                        -- 버텍스 서비스 계정 JSON: 필요한 칸만 남겨서 저장
    begin j := k::jsonb; exception when others then raise exception 'bad key'; end;
    if j->>'type' is distinct from 'service_account' or coalesce(j->>'private_key', '') = '' or coalesce(j->>'client_email', '') = '' or coalesce(j->>'project_id', '') = '' then
      raise exception 'bad key';
    end if;
    k := jsonb_build_object('type', 'service_account', 'project_id', j->>'project_id', 'private_key_id', coalesce(j->>'private_key_id', ''),
      'private_key', j->>'private_key', 'client_email', j->>'client_email', 'token_uri', coalesce(j->>'token_uri', 'https://oauth2.googleapis.com/token'))::text;
    if char_length(k) > 8000 then raise exception 'bad key'; end if;
  elsif k !~ '^[A-Za-z0-9._-]+$' or char_length(k) not between 20 and 300 then raise exception 'bad key';     -- AIza… 와 새 모양 AQ.… 둘 다
  end if;
  insert into zu_keys (owner, key) values (_me(), k) on conflict (owner) do update set key = excluded.key, updated_at = now();
  return true;
end $$;
revoke all on function public.zu_key_set(text) from public, anon;
grant execute on function public.zu_key_set(text) to authenticated;
create or replace function public.zu_work_key(o uuid) returns text
language sql stable security definer set search_path = public as $$ select key from zu_keys where owner = o $$;
revoke all on function public.zu_work_key(uuid) from public, anon, authenticated;
grant execute on function public.zu_work_key(uuid) to service_role;
update public.zu_chars set world_id = (select min(id) from public.zu_worlds) where use_world and world_id is null;
alter table public.zu_chars add column if not exists lang text not null default 'ko' check (char_length(lang) <= 8);   -- 캐릭터가 쓰는 말 (ko 가 아니면 한국어 번역도 같이)
create table if not exists public.zu_usage (
  owner uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null,
  n int not null default 0,
  primary key (owner, day, kind)
);
alter table public.zu_usage enable row level security;
create table if not exists public.zu_limits (kind text primary key, n int not null);
alter table public.zu_limits enable row level security;
-- reply 는 대화(상대)마다 하루 n 번 (kind = 'reply:<상대 계정>')
insert into public.zu_limits values ('reply', 10), ('comment', 20), ('post', 5), ('img', 5), ('spont', 6) on conflict (kind) do update set n = excluded.n;

create or replace function public._zu_day() returns date language sql stable as $$ select (now() at time zone 'Asia/Seoul')::date $$;
-- 모델 사용 내역 (주인 · 날짜 · 모델별 횟수 · 토큰). 일꾼만 쓰고, 주인은 zu_char_get 의 mhist 로 봄
create table if not exists public.zu_model_use (
  owner uuid not null references auth.users(id) on delete cascade,
  day date not null,
  model text not null check (char_length(model) <= 80),
  n int not null default 0,
  tok bigint not null default 0,
  primary key (owner, day, model)
);
alter table public.zu_model_use enable row level security;
create or replace function public.zu_muse(o uuid, m text, t int) returns void
language sql security definer set search_path = public as $$
  insert into zu_model_use (owner, day, model, n, tok) values (o, _zu_day(), left(m, 80), 1, greatest(coalesce(t, 0), 0))
  on conflict (owner, day, model) do update set n = zu_model_use.n + 1, tok = zu_model_use.tok + excluded.tok;
  delete from zu_model_use where owner = o and day < _zu_day() - 60
$$;
revoke all on function public.zu_muse(uuid, text, int) from public, anon, authenticated;
grant execute on function public.zu_muse(uuid, text, int) to service_role;
-- 캐릭터의 디엠 기억: 캐릭터(acc)가 상대(other)와 디엠하며 쌓은 요약 (일꾼만 읽고 씀)
create table if not exists public.zu_dm_mem (
  acc uuid not null references public.accounts(id) on delete cascade,
  other uuid not null references public.accounts(id) on delete cascade,
  mem text not null default '' check (char_length(mem) <= 2000),
  n int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (acc, other)
);
alter table public.zu_dm_mem enable row level security;
revoke all on public.zu_dm_mem from anon, authenticated;
create or replace function public.zu_dm_mem_get(a uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(m.other, m.mem), '{}') from zu_dm_mem m where m.acc = a
$$;
create or replace function public.zu_dm_mem_set(a uuid, b uuid, t text) returns void
language sql security definer set search_path = public as $$
  insert into zu_dm_mem (acc, other, mem, n) values (a, b, left(coalesce(t, ''), 2000), 1)
  on conflict (acc, other) do update set mem = excluded.mem, n = zu_dm_mem.n + 1, updated_at = now()
$$;
revoke all on function public.zu_dm_mem_get(uuid), public.zu_dm_mem_set(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.zu_dm_mem_get(uuid), public.zu_dm_mem_set(uuid, uuid, text) to service_role;
-- 새 게시물에 AI 사진 (내 AI 키 · 관리자만): 부탁을 넣으면 일꾼이 그 사람 키로 그려서 여기 넣어 둠 → 앱이 받아서 게시물에 붙임
create table if not exists public.zu_img_req (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  prompt text not null check (char_length(prompt) between 1 and 600),
  status text not null default 'wait' check (status in ('wait', 'ok', 'fail')),
  data text,
  ratio text not null default '1:1',
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.zu_img_req enable row level security;
alter table public.zu_img_req add column if not exists ratio text not null default '1:1';
revoke all on public.zu_img_req from anon, authenticated;
drop function if exists public.zu_img_ask(text);
create or replace function public.zu_img_ask(p text, r text default '1:1') returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  if _me() is null then raise exception 'login'; end if;
  if not (exists (select 1 from zu_keys where owner = _me()) or exists (select 1 from zu_admins where uid = _me())) then raise exception 'no key'; end if;
  if coalesce(btrim(p), '') = '' then raise exception 'empty'; end if;
  delete from zu_img_req where owner = _me() and created_at < now() - interval '1 day';
  if (select count(*) from zu_img_req where owner = _me() and status = 'wait') >= 3 then raise exception 'busy'; end if;
  insert into zu_img_req (owner, prompt, ratio) values (_me(), left(btrim(p), 600), case when r in ('1:1', '4:5', '3:4', '16:9', '9:16') then r else '1:1' end) returning id into v;
  return v;
end $$;
create or replace function public.zu_img_get(rid bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', r.status, 'data', case when r.status = 'ok' then r.data end) from zu_img_req r where r.id = rid and r.owner = _me()
$$;
revoke all on function public.zu_img_ask(text, text), public.zu_img_get(bigint) from public, anon;
grant execute on function public.zu_img_ask(text, text), public.zu_img_get(bigint) to authenticated;
create or replace function public.zu_work_img_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'owner', r.owner, 'prompt', r.prompt, 'ratio', r.ratio,
    'has_key', exists (select 1 from zu_keys k where k.owner = r.owner), 'admin', exists (select 1 from zu_admins d where d.uid = r.owner),
    'img_model', coalesce((select p.img_model from zu_ai_pref p where p.owner = r.owner), '')) order by r.id), '[]')
  from (select * from zu_img_req where status = 'wait' and created_at > now() - interval '30 minutes' order by id limit 10) r
$$;
create or replace function public.zu_work_img_done(rid bigint, d text) returns void
language sql security definer set search_path = public as $$
  update zu_img_req set status = case when coalesce(d, '') = '' then 'fail' else 'ok' end, data = nullif(d, ''), done_at = now() where id = rid;
  update zu_img_req set status = 'fail', done_at = now() where status = 'wait' and created_at < now() - interval '30 minutes';
  delete from zu_img_req where created_at < now() - interval '1 day'
$$;
revoke all on function public.zu_work_img_list(), public.zu_work_img_done(bigint, text) from public, anon, authenticated;
grant execute on function public.zu_work_img_list(), public.zu_work_img_done(bigint, text) to service_role;
-- 설정 → 내 AI 키 · 모델 (키 내용은 절대 안 나감)
create or replace function public.zu_ai_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('has_key', exists(select 1 from zu_keys k where k.owner = x.me),
    'key_kind', (select case when left(k.key, 1) = '{' then 'json' else 'key' end from zu_keys k where k.owner = x.me), 'model', coalesce(p.model, ''), 'img_model', coalesce(p.img_model, ''),
    'admin', exists(select 1 from zu_admins d where d.uid = x.me),
    'mhist', (select coalesce(jsonb_agg(jsonb_build_object('day', m.day, 'model', m.model, 'n', m.n, 'tok', m.tok) order by m.day desc, m.n desc), '[]')
              from zu_model_use m where m.owner = x.me and m.day > _zu_day() - 14))
  from (select _me() me) x left join zu_ai_pref p on p.owner = x.me
  where x.me is not null
$$;
create or replace function public.zu_ai_model(m text, im text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if _me() is null then raise exception 'login'; end if;
  if not (exists(select 1 from zu_keys where owner = _me()) or exists(select 1 from zu_admins where uid = _me())) then raise exception 'no key'; end if;
  insert into zu_ai_pref (owner, model, img_model) values (_me(), left(btrim(coalesce(m, '')), 80), left(btrim(coalesce(im, '')), 80))
  on conflict (owner) do update set model = excluded.model, img_model = excluded.img_model, updated_at = now();
  return true;
end $$;
revoke all on function public.zu_ai_get(), public.zu_ai_model(text, text) from public, anon;
grant execute on function public.zu_ai_get(), public.zu_ai_model(text, text) to authenticated;
-- 예전에 캐릭터 설정에서 고른 모델 → 키 쪽으로 옮김 (한 번)
insert into public.zu_ai_pref (owner, model, img_model) select c.owner, c.model, c.img_model from public.zu_chars c
 where c.model <> '' or c.img_model <> '' on conflict (owner) do nothing;
update public.zu_chars set model = '', img_model = '' where model <> '' or img_model <> '';

-- 내 캐릭터 설정 보기 · 바꾸기 (로그인한 사람). ck = 캐릭터 계정 (zu-ai, zu-ai2 …, 안 주면 zu-ai)
drop function if exists public.zu_char_get();
drop function if exists public.zu_char_set(jsonb);
drop function if exists public.zu_char_ask(text, boolean);
create or replace function public.zu_char_get(ck text default 'zu-ai') returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('account', a.id, 'persona', coalesce(c.persona, ''), 'auto_post', coalesce(c.auto_post, true),
    'auto_reply', coalesce(c.auto_reply, true), 'auto_img', coalesce(c.auto_img, false), 'world_id', c.world_id, 'lang', coalesce(c.lang, 'ko'), 'look', coalesce(c.look, ''),
    'relations', coalesce(c.relations, ''), 'model', coalesce(c.model, ''), 'img_model', coalesce(c.img_model, ''),
    'has_key', exists(select 1 from zu_keys k where k.owner = _me()), 'admin', exists(select 1 from zu_admins d where d.uid = _me()),
    'ask_at', c.ask_at, 'ask_post', coalesce(c.ask_post, ''), 'ask_img', coalesce(c.ask_img, false), 'ask_res', coalesce(c.ask_res, ''), 'ask_done', c.ask_done,
    'look_refs', to_jsonb(coalesce(c.look_refs, '{}')), 'cm_rate', coalesce(c.cm_rate, 2), 'partner', c.partner, 'solo', coalesce(c.solo, false),
    'worlds', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name) order by w.id), '[]') from zu_worlds w),
    'usage', (select coalesce(jsonb_object_agg(x.kind, x.n), '{}') from (select split_part(u.kind, ':', 1) kind, sum(u.n)::int n from zu_usage u
               where u.owner = _me() and u.day = _zu_day() group by 1) x),
    'limits', (select coalesce(jsonb_object_agg(l.kind, l.n), '{}') from zu_limits l),
    'mhist', (select coalesce(jsonb_agg(jsonb_build_object('day', m.day, 'model', m.model, 'n', m.n, 'tok', m.tok) order by m.day desc, m.n desc), '[]')
              from zu_model_use m where m.owner = _me() and m.day > _zu_day() - 14))
  from accounts a left join zu_chars c on c.account = a.id
  where a.owner = _me() and a.ckey = coalesce(nullif(ck, ''), 'zu-ai') and coalesce(nullif(ck, ''), 'zu-ai') ~ '^zu-ai[0-9]*$'
$$;
create or replace function public.zu_char_set(v jsonb, ck text default 'zu-ai') returns void
language plpgsql security definer set search_path = public as $$
declare a uuid; old uuid[]; nr uuid[]; x jsonb;
begin
  select id into a from accounts where owner = _me() and ckey = coalesce(nullif(ck, ''), 'zu-ai') and coalesce(nullif(ck, ''), 'zu-ai') ~ '^zu-ai[0-9]*$';
  if a is null then raise exception 'no char'; end if;
  insert into zu_chars (account, owner, persona, auto_post, auto_reply, auto_img, world_id, lang, look, relations, model, img_model, cm_rate, partner, solo)
  values (a, _me(), left(coalesce(v->>'persona', ''), 20000), coalesce((v->>'auto_post')::boolean, true),
          coalesce((v->>'auto_reply')::boolean, true), coalesce((v->>'auto_img')::boolean, false),
          (select id from zu_worlds where id::text = v->>'world_id'), left(coalesce(nullif(v->>'lang', ''), 'ko'), 8), left(coalesce(v->>'look', ''), 2000),
          left(coalesce(v->>'relations', ''), 3000), left(coalesce(v->>'model', ''), 80), left(coalesce(v->>'img_model', ''), 80),
          least(3, greatest(0, coalesce((v->>'cm_rate')::int, 2))),
          (select x.id from accounts x where x.id::text = v->>'partner' and x.owner = _me() and regexp_replace(x.ckey, '^[^-]+-', '') ~ '^me(_|$)'),
          coalesce((v->>'solo')::boolean, false))
  on conflict (account) do update set persona = excluded.persona, auto_post = excluded.auto_post,
    auto_reply = excluded.auto_reply, auto_img = excluded.auto_img, world_id = excluded.world_id, lang = excluded.lang, look = excluded.look,
    relations = excluded.relations, model = excluded.model, img_model = excluded.img_model, cm_rate = excluded.cm_rate, partner = excluded.partner, solo = excluded.solo, updated_at = now();
  if jsonb_typeof(v->'refs') = 'array' then          -- 외형 참고 사진: 남길 것(id) + 새 사진({data}) → 최대 3장, 뺀 사진은 지움
    select coalesce(look_refs, '{}') into old from zu_chars where account = a;
    nr := '{}';
    for x in select * from jsonb_array_elements(v->'refs') loop
      exit when coalesce(array_length(nr, 1), 0) >= 3;
      if jsonb_typeof(x) = 'string' and (x #>> '{}')::uuid = any(old) then nr := nr || (x #>> '{}')::uuid;
      elsif jsonb_typeof(x) = 'object' and coalesce(x->>'data', '') <> '' then nr := nr || _img(_me(), x->>'data', false);
      end if;
    end loop;
    delete from images where owner = _me() and id = any(old) and not (id = any(nr));
    update zu_chars set look_refs = nr where account = a;
  end if;
end $$;
-- 지금 게시물 부탁 (note 가 null 이면 부탁 취소)
create or replace function public.zu_char_ask(note text, img boolean, ck text default 'zu-ai') returns boolean
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select id into a from accounts where owner = _me() and ckey = coalesce(nullif(ck, ''), 'zu-ai') and coalesce(nullif(ck, ''), 'zu-ai') ~ '^zu-ai[0-9]*$';
  if a is null then raise exception 'no char'; end if;
  if note is null then update zu_chars set ask_at = null where account = a; return false; end if;
  insert into zu_chars (account, owner, ask_at, ask_post, ask_img) values (a, _me(), now(), left(btrim(note), 300), coalesce(img, false))
  on conflict (account) do update set ask_at = now(), ask_post = excluded.ask_post, ask_img = excluded.ask_img;
  return true;
end $$;
revoke all on function public.zu_char_ask(text, boolean, text) from public, anon;
grant execute on function public.zu_char_ask(text, boolean, text) to authenticated;

-- 일꾼용 (service_role 만)
create or replace function public.zu_work_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('account', a.id, 'ckey', a.ckey, 'owner', a.owner, 'handle', a.handle, 'name', a.name, 'bio', a.bio,
    'persona', coalesce(c.persona, ''), 'auto_post', coalesce(c.auto_post, true), 'auto_reply', coalesce(c.auto_reply, true),
    'auto_img', coalesce(c.auto_img, false), 'world_id', c.world_id, 'lang', coalesce(c.lang, 'ko'), 'look', coalesce(c.look, ''), 'relations', coalesce(c.relations, ''),
    'model', coalesce(nullif((select p.model from zu_ai_pref p where p.owner = a.owner), ''), c.model, ''),
    'img_model', coalesce(nullif((select p.img_model from zu_ai_pref p where p.owner = a.owner), ''), c.img_model, ''),
    'has_key', exists(select 1 from zu_keys k where k.owner = a.owner), 'admin', exists(select 1 from zu_admins d where d.uid = a.owner),
    'ask_at', c.ask_at, 'ask_post', coalesce(c.ask_post, ''), 'ask_img', coalesce(c.ask_img, false), 'look_refs', to_jsonb(coalesce(c.look_refs, '{}')), 'cm_rate', coalesce(c.cm_rate, 2), 'partner', c.partner, 'solo', coalesce(c.solo, false), 'last_post', c.last_post, 'seen', coalesce(c.seen, a.created_at))), '[]')
  from accounts a left join zu_chars c on c.account = a.id where a.ckey ~ '^zu-ai[0-9]*$'
$$;
create or replace function public.zu_work_imgs(o uuid, ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$ select _imgs(o, ids) $$;
create or replace function public.zu_work_state(o uuid, since timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$ select _state(o, since) $$;
create or replace function public.zu_work_act(o uuid, acts jsonb) returns jsonb
language sql security definer set search_path = public as $$ select _act(o, acts, true) $$;
create or replace function public.zu_use(o uuid, k text) returns boolean      -- 한도 안이면 1 늘리고 true
language plpgsql security definer set search_path = public as $$
declare lim int; cur int;
begin
  select n into lim from zu_limits where kind = split_part(k, ':', 1); if lim is null then return false; end if;
  -- 내 구글 열쇠가 있으면 넉넉하게 (그래도 끝없이는 아님: 구글 무료 한도를 다 쓰지 않게). 'spont'(먼저 말 걸기)는 그대로
  if exists(select 1 from zu_keys where owner = o) or exists(select 1 from zu_admins where uid = o) then
    lim := case split_part(k, ':', 1) when 'comment' then 2147483647 when 'post' then 2147483647 when 'img' then 2147483647 else lim end;
  end if;
  insert into zu_usage (owner, day, kind, n) values (o, _zu_day(), k, 0) on conflict do nothing;
  update zu_usage set n = n + 1 where owner = o and day = _zu_day() and kind = k and n < lim returning n into cur;
  return cur is not null;
end $$;
create or replace function public.zu_unuse(o uuid, k text) returns void        -- 못 한 일(오류 · 안 올라감)은 한도 돌려줌
language sql security definer set search_path = public as $$
  update zu_usage set n = greatest(n - 1, 0) where owner = o and day = _zu_day() and kind = k
$$;
create or replace function public.zu_work_done(acc uuid, seen timestamptz, posted boolean) returns void
language sql security definer set search_path = public as $$
  insert into zu_chars (account, owner, seen, last_post) select a.id, a.owner, seen, case when posted then now() end from accounts a where a.id = acc
  on conflict (account) do update set seen = greatest(zu_chars.seen, excluded.seen),
    last_post = case when posted then now() else zu_chars.last_post end
$$;
create or replace function public.zu_work_ask_done(acc uuid, res text) returns void
language sql security definer set search_path = public as $$
  update zu_chars set ask_at = null, ask_res = left(coalesce(res, ''), 20), ask_done = now() where account = acc
$$;
revoke all on function public.zu_work_ask_done(uuid, text) from public, anon, authenticated;
grant execute on function public.zu_work_ask_done(uuid, text) to service_role;
revoke all on function public._zu_day(), public.zu_work_list(), public.zu_work_state(uuid, timestamptz), public.zu_work_act(uuid, jsonb), public.zu_work_imgs(uuid, uuid[]),
  public.zu_use(uuid, text), public.zu_unuse(uuid, text), public.zu_work_done(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.zu_work_list(), public.zu_work_state(uuid, timestamptz), public.zu_work_act(uuid, jsonb), public.zu_work_imgs(uuid, uuid[]),
  public.zu_use(uuid, text), public.zu_unuse(uuid, text), public.zu_work_done(uuid, timestamptz, boolean) to service_role;
revoke all on function public.zu_char_get(text), public.zu_char_set(jsonb, text) from public, anon;
grant execute on function public.zu_char_get(text), public.zu_char_set(jsonb, text) to authenticated;

-- ---------------------------------------------------------------- 관리자 · 오류 제보 · 공용 세계관
create or replace function public._is_admin(u uuid) returns boolean
language sql stable security definer set search_path = public as $$ select u is not null and exists (select 1 from zu_admins where uid = u) $$;
create or replace function public.zu_admin() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('admin', _is_admin(_me()), 'none', not exists (select 1 from zu_admins))
$$;
create or replace function public.zu_admin_claim() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if _me() is null then return false; end if;
  lock table zu_admins in exclusive mode;
  if exists (select 1 from zu_admins) then return _is_admin(_me()); end if;
  insert into zu_admins values (_me()); return true;
end $$;

-- 관리자: 내 AI 키를 등록한 사람들 (키 내용은 절대 안 나감 · 종류 · 날짜 · 계정만)
create or replace function public.zu_admin_keys() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'kind', case when left(k.key, 1) = '{' then 'json' else 'key' end, 'at', k.updated_at, 'model', coalesce(p.model, ''),
    'use14', (select coalesce(sum(m.n), 0) from zu_model_use m where m.owner = k.owner and m.day > _zu_day() - 14),
    'accs', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'handle', a.handle, 'name', a.name, 'photo', a.photo, 'ckey', a.ckey, 'site', a.site)
              order by (a.ckey ~ '-me(_[0-9a-z]+)?$') desc, a.created_at), '[]') from accounts a where a.owner = k.owner)
    ) order by k.updated_at desc), '[]') from zu_keys k left join zu_ai_pref p on p.owner = k.owner);
end $$;
revoke all on function public.zu_admin_keys() from public, anon;
grant execute on function public.zu_admin_keys() to authenticated;
create table if not exists public.reports (
  id bigserial primary key,
  uid uuid references auth.users(id) on delete set null,
  site text not null default '' check (char_length(site) <= 40),
  text text not null check (char_length(text) between 1 and 2000),
  info text not null default '' check (char_length(info) <= 300),
  created_at timestamptz not null default now(),
  notified boolean not null default false,
  done boolean not null default false
);
alter table public.reports enable row level security;
-- 제보 보내기: 로그인 안 해도 됨 (스팸 막이: 하루 전체 300개 · 한 사람 한 시간 10개)
create or replace function public.report_bug(t text, site text default '', info text default '') returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(t, ''))) = 0 then raise exception 'empty'; end if;
  if (select count(*) from reports where created_at > now() - interval '1 day') >= 300 then raise exception 'busy'; end if;
  if _me() is not null and (select count(*) from reports where uid = _me() and created_at > now() - interval '1 hour') >= 10 then raise exception 'many'; end if;
  insert into reports (uid, site, text, info) values (_me(), left(coalesce(site, ''), 40), left(trim(t), 2000), left(coalesce(info, ''), 300));
  return true;
end $$;
create or replace function public.zu_reports() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'site', r.site, 'text', r.text, 'info', r.info, 'at', r.created_at, 'done', r.done,
    'who', (select a.handle from accounts a where a.owner = r.uid order by (a.ckey like '%-me') desc, a.created_at limit 1)) order by r.created_at desc), '[]')
    from (select * from reports order by created_at desc limit 200) r);
end $$;
create or replace function public.zu_report_done(rid bigint, v boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  update reports set done = v where id = rid;
end $$;
create or replace function public.zu_reports_notify() returns int      -- 알림 보낼 새 제보 수 (보낸 걸로 표시)
language sql security definer set search_path = public as $$
  with x as (update reports set notified = true where not notified returning 1) select count(*)::int from x
$$;
drop function if exists public.zu_world_get();
drop function if exists public.zu_world_set(text);
drop function if exists public.zu_work_world();
alter table public.zu_worlds add column if not exists rels text not null default '' check (char_length(rels) <= 10000);   -- 관계 · 러브라인 (@아이디 - @아이디 : 관계)
alter table public.zu_worlds add column if not exists profs jsonb not null default '[]' check (jsonb_typeof(profs) = 'array' and pg_column_size(profs) <= 60000);   -- 캐릭터 프로필 (로어북): [{h, name, age, prof, calls}]
create or replace function public.zu_worlds_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'text', w.text, 'rels', w.rels, 'profs', w.profs, 'at', w.updated_at,
    'used', (select count(*) from zu_chars c where c.world_id = w.id),
    'users', (select count(*) from acc_worlds aw join accounts a on a.id = aw.account where aw.world_id = w.id and regexp_replace(a.ckey, '^[^-]+-', '') ~ '^me(_|$)')) order by w.id), '[]') from zu_worlds w);
end $$;
drop function if exists public.zu_world_save(bigint, text, text);
drop function if exists public.zu_world_save(bigint, text, text, text);
create or replace function public.zu_world_save(wid bigint, nm text, t text, rl text default null, pf jsonb default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare r bigint;
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  if pf is not null and jsonb_typeof(pf) <> 'array' then raise exception 'bad profs'; end if;
  if wid is null then
    insert into zu_worlds (name, text, rels, profs) values (left(trim(nm), 40), left(coalesce(t, ''), 20000), left(coalesce(rl, ''), 10000), coalesce(pf, '[]')) returning id into r;
  else
    update zu_worlds set name = left(trim(nm), 40), text = left(coalesce(t, ''), 20000), rels = coalesce(left(rl, 10000), rels), profs = coalesce(pf, profs), updated_at = now() where id = wid returning id into r;
  end if;
  return r;
end $$;
create or replace function public.zu_world_del(wid bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  delete from zu_worlds where id = wid;
end $$;
create or replace function public.zu_work_worlds() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id::text, jsonb_build_object('name', name, 'text', text, 'rels', rels, 'profs', profs)), '{}') from zu_worlds
$$;
revoke all on function public._is_admin(uuid), public.zu_reports_notify(), public.zu_work_worlds() from public, anon, authenticated;
grant execute on function public.zu_reports_notify(), public.zu_work_worlds() to service_role;
revoke all on function public.zu_admin(), public.zu_admin_claim(), public.zu_reports(), public.zu_report_done(bigint, boolean),
  public.zu_worlds_get(), public.zu_world_save(bigint, text, text, text, jsonb), public.zu_world_del(bigint) from public, anon;
grant execute on function public.zu_admin(), public.zu_admin_claim(), public.zu_reports(), public.zu_report_done(bigint, boolean),
  public.zu_worlds_get(), public.zu_world_save(bigint, text, text, text, jsonb), public.zu_world_del(bigint) to authenticated;
revoke all on function public.report_bug(text, text, text) from public;
grant execute on function public.report_bug(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- 실시간 (알림 바로 오게)
do $$ begin
  alter publication supabase_realtime add table public.follows, public.comments, public.likes, public.posts;
exception when others then null; end $$;

-- 이미 두 번 들어간 댓글 정리: 같은 글 · 같은 계정 · 같은 말 · 3분 안 → 먼저 것만 남기고 답글은 그쪽으로
do $$
declare r record;
begin
  for r in
    select c2.id as dup, (select c1.id from comments c1 where c1.post = c2.post and c1.account = c2.account and c1.text = c2.text
                           and (c1.created_at, c1.id) < (c2.created_at, c2.id) and c2.created_at - c1.created_at < interval '3 minutes'
                           order by c1.created_at, c1.id limit 1) as keep
    from comments c2 order by c2.created_at desc
  loop
    if r.keep is not null and exists (select 1 from comments where id = r.dup) then
      update comments set reply_to = r.keep where reply_to = r.dup;
      delete from comments where id = r.dup;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- 연동 (로그인 방법이 달라 따로 생긴 나를 하나로)
alter table public.accounts alter column owner set default _me();
alter table public.images alter column owner set default _me();
alter table public.posts alter column owner set default _me();
alter table public.likes alter column owner set default _me();
alter table public.comments alter column owner set default _me();
create table if not exists public.link_codes (
  code text primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  exp timestamptz not null,
  tries int not null default 0
);
alter table public.link_codes enable row level security;
create table if not exists public.link_tries (uid uuid not null, at timestamptz not null default now());
alter table public.link_tries enable row level security;

create or replace function public._merge(a uuid, m uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if a = m then return; end if;
  update accounts x set ckey = x.ckey || '_' || substr(md5(x.id::text), 1, 4)
    where x.owner = a and exists (select 1 from accounts y where y.owner = m and y.ckey = x.ckey);
  update accounts set owner = m where owner = a;
  update posts x set lid = x.lid || '_' || substr(md5(x.id::text), 1, 4) where x.owner = a and x.lid is not null and exists (select 1 from posts y where y.owner = m and y.lid = x.lid);
  update posts set owner = m where owner = a;
  update comments x set lid = x.lid || '_' || substr(md5(x.id::text), 1, 4) where x.owner = a and x.lid is not null and exists (select 1 from comments y where y.owner = m and y.lid = x.lid);
  update comments set owner = m where owner = a;
  update dms x set lid = x.lid || '_' || substr(md5(x.id::text), 1, 4) where x.owner = a and x.lid is not null and exists (select 1 from dms y where y.owner = m and y.lid = x.lid);
  update dms set owner = m where owner = a;
  update likes set owner = m where owner = a;
  update images set owner = m where owner = a;
  update zu_chars set owner = m where owner = a;
  delete from zu_usage where owner = a;
  if exists (select 1 from zu_keys where owner = m) then delete from zu_keys where owner = a; else update zu_keys set owner = m where owner = a; end if;
  delete from bot_keys2 x where x.owner = a and exists (select 1 from bot_keys2 y where y.owner = m and y.site = x.site);
  update bot_keys2 set owner = m where owner = a;
  if exists (select 1 from bot_keys where owner = m) then delete from bot_keys where owner = a; else update bot_keys set owner = m where owner = a; end if;
  if exists (select 1 from zu_admins where uid = a) then insert into zu_admins values (m) on conflict do nothing; end if;
  delete from follows f where acc_owner(f.follower) = m and acc_owner(f.followee) = m and f.status <> 'ok';
  update follows f set status = 'ok' where acc_owner(f.follower) = m and acc_owner(f.followee) = m;
  delete from link_codes where owner = a;
  update owner_links set main = m where main = a;
  insert into owner_links (alt, main) values (a, m) on conflict (alt) do update set main = excluded.main, at = now();
end $$;

create or replace function public.zz_link_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'login'; end if;
  delete from link_codes where exp < now() or owner = _me();
  c := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 8));
  insert into link_codes (code, owner, exp) values (c, _me(), now() + interval '30 minutes');
  return c;
end $$;

create or replace function public.zz_link_use(c text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m uuid; a uuid := _me();
begin
  if auth.uid() is null then raise exception 'login'; end if;
  if (select count(*) from link_tries where uid = auth.uid() and at > now() - interval '1 hour') >= 10 then raise exception 'many'; end if;
  insert into link_tries (uid) values (auth.uid());
  select owner into m from link_codes where code = upper(btrim(coalesce(c, ''))) and exp > now();
  if m is null then raise exception 'bad code'; end if;
  m := coalesce((select main from owner_links where alt = m), m);
  if m = a then return jsonb_build_object('ok', true, 'same', true); end if;
  perform _merge(a, m);
  if auth.uid() <> a then perform _merge(auth.uid(), m); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.zz_link_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('linked', (select count(*) from owner_links where main = _me()) + (case when exists (select 1 from owner_links where alt = auth.uid()) then 1 else 0 end))
$$;

revoke all on function public._merge(uuid, uuid) from public, anon, authenticated;
revoke all on function public.zz_link_code(), public.zz_link_use(text), public.zz_link_info() from public, anon;
grant execute on function public.zz_link_code(), public.zz_link_use(text), public.zz_link_info() to authenticated;

-- ---------------------------------------------------------------- t · cotalk 캐릭터도 공용 세계관 고르기 (zzunsta 캐릭터는 zu_chars.world_id)
create table if not exists public.acc_worlds (
  account uuid primary key references public.accounts(id) on delete cascade,
  world_id bigint references public.zu_worlds(id) on delete cascade
);
alter table public.acc_worlds enable row level security;
create or replace function public.zz_worlds() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'list', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by id), '[]') from zu_worlds),
    'mine', (select coalesce(jsonb_object_agg(a.ckey, w.world_id), '{}') from acc_worlds w join accounts a on a.id = w.account where a.owner = _me()))
$$;
create or replace function public.zz_acc_world(ck text, wid bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select id into a from accounts where owner = _me() and ckey = ck;
  if a is null then raise exception 'no account'; end if;
  if wid is null then delete from acc_worlds where account = a; return true; end if;
  if not exists (select 1 from zu_worlds where id = wid) then raise exception 'no world'; end if;
  insert into acc_worlds values (a, wid) on conflict (account) do update set world_id = excluded.world_id;
  return true;
end $$;
create or replace function public.bot_worlds(k text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return (select coalesce(jsonb_object_agg(a.ckey, jsonb_build_object('name', z.name, 'text', z.text, 'rels', z.rels, 'profs', z.profs, 'handle', a.handle)), '{}')
          from acc_worlds w join accounts a on a.id = w.account join zu_worlds z on z.id = w.world_id where a.owner = o);
end $$;
create or replace function public.zu_work_accworlds() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(account::text, world_id), '{}') from acc_worlds where world_id is not null
$$;
revoke all on function public.zz_worlds(), public.zz_acc_world(text, bigint) from public, anon;
grant execute on function public.zz_worlds(), public.zz_acc_world(text, bigint) to authenticated;
revoke all on function public.bot_worlds(text) from public;
grant execute on function public.bot_worlds(text) to anon, authenticated;
revoke all on function public.zu_work_accworlds() from public, anon, authenticated;
grant execute on function public.zu_work_accworlds() to service_role;

-- ---------------------------------------------------------------- 세계관 프로필 공유: 캐릭터 주인이 고르면 같은 세계관 쓰는 사람 · 캐릭터들이 소개를 봄
create table if not exists public.acc_profs (
  account uuid primary key references public.accounts(id) on delete cascade,
  share boolean not null default false,
  name text not null default '' check (char_length(name) <= 40),
  age text not null default '' check (char_length(age) <= 20),
  prof text not null default '' check (char_length(prof) <= 8000),
  calls text not null default '' check (char_length(calls) <= 800),
  updated_at timestamptz not null default now()
);
alter table public.acc_profs enable row level security;
alter table public.acc_profs drop constraint if exists acc_profs_prof_check;          -- 소개 글자 수 늘림
alter table public.acc_profs add constraint acc_profs_prof_check check (char_length(prof) <= 8000);
create or replace function public._acc_world(acc uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select world_id from acc_worlds where account = acc), (select world_id from zu_chars where account = acc))
$$;
create or replace function public._world_profs(wid bigint) returns jsonb     -- 관리자가 적은 프로필 + 주인이 공유한 소개 (같은 아이디면 관리자 것)
language sql stable security definer set search_path = public as $$
  with adm as (select coalesce((select profs from zu_worlds where id = wid), '[]') j),
  sh as (select jsonb_build_object('h', a.handle, 'name', coalesce(nullif(p.name, ''), a.name, ''), 'age', p.age, 'prof', p.prof, 'calls', p.calls, 'shared', true) x
         from acc_profs p join accounts a on a.id = p.account
         where p.share and _acc_world(p.account) = wid
           and not exists (select 1 from jsonb_array_elements((select j from adm)) e where lower(e->>'h') = lower(a.handle)))
  select (select j from adm) || coalesce((select jsonb_agg(x) from sh), '[]')
$$;
create or replace function public.zz_prof_get(ck text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('world', _acc_world(a.id), 'share', coalesce(p.share, false), 'name', coalesce(p.name, ''), 'age', coalesce(p.age, ''), 'prof', coalesce(p.prof, ''), 'calls', coalesce(p.calls, ''))
  from accounts a left join acc_profs p on p.account = a.id where a.owner = _me() and a.ckey = ck
$$;
create or replace function public.zz_prof_save(ck text, sh boolean, nm text, ag text, pr text, cl text) returns boolean
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select id into a from accounts where owner = _me() and ckey = ck;
  if a is null then raise exception 'no account'; end if;
  insert into acc_profs (account, share, name, age, prof, calls) values (a, coalesce(sh, false), left(coalesce(nm, ''), 40), left(coalesce(ag, ''), 20), left(coalesce(pr, ''), 8000), left(coalesce(cl, ''), 800))
  on conflict (account) do update set share = excluded.share, name = excluded.name, age = excluded.age, prof = excluded.prof, calls = excluded.calls, updated_at = now();
  return true;
end $$;
create or replace function public.zz_world_people(wid bigint) returns jsonb   -- 이 세계관을 쓰는 사람만 볼 수 있음
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from accounts a where a.owner = _me() and _acc_world(a.id) = wid) and not _is_admin(_me()) then raise exception 'not in world'; end if;
  return jsonb_build_object('name', (select name from zu_worlds where id = wid), 'people', _world_profs(wid));
end $$;
create or replace function public.zu_work_worlds() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id::text, jsonb_build_object('name', name, 'text', text, 'rels', rels, 'profs', _world_profs(id))), '{}') from zu_worlds
$$;
create or replace function public.bot_worlds(k text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return (select coalesce(jsonb_object_agg(a.ckey, jsonb_build_object('name', z.name, 'text', z.text, 'rels', z.rels, 'profs', _world_profs(z.id), 'handle', a.handle)), '{}')
          from acc_worlds w join accounts a on a.id = w.account join zu_worlds z on z.id = w.world_id where a.owner = o);
end $$;
revoke all on function public._acc_world(uuid), public._world_profs(bigint) from public, anon, authenticated;
revoke all on function public.zz_prof_get(text), public.zz_prof_save(text, boolean, text, text, text, text), public.zz_world_people(bigint) from public, anon;
grant execute on function public.zz_prof_get(text), public.zz_prof_save(text, boolean, text, text, text, text), public.zz_world_people(bigint) to authenticated;
revoke all on function public.zu_work_worlds() from public, anon, authenticated;
grant execute on function public.zu_work_worlds() to service_role;
create or replace function public.bot_world_mates(k text) returns jsonb   -- 내 계정마다 같은 공용 세계관에 있는 계정 id 들
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return (select coalesce(jsonb_object_agg(a.ckey, (select coalesce(jsonb_agg(m.account), '[]') from (
      select x.account from acc_worlds x where x.world_id = w.world_id and x.account <> a.id
      union select c.account from zu_chars c where c.world_id = w.world_id and c.account <> a.id) m)), '{}')
    from acc_worlds w join accounts a on a.id = w.account where a.owner = o);
end $$;
revoke all on function public.bot_world_mates(text) from public;
grant execute on function public.bot_world_mates(text) to anon, authenticated;
revoke all on function public.bot_worlds(text) from public;
grant execute on function public.bot_worlds(text) to anon, authenticated;

-- ---------------------------------------------------------------- 소속: 관리자가 세계관마다 소속 목록을 만들고, 프로필 · 공유 소개에서 하나 고름 (같은 소속끼리 서로 앎)
alter table public.zu_worlds add column if not exists orgs jsonb not null default '[]' check (jsonb_typeof(orgs) = 'array' and pg_column_size(orgs) <= 20000);
alter table public.acc_profs add column if not exists org text not null default '' check (char_length(org) <= 40);
create or replace function public.zu_worlds_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'text', w.text, 'rels', w.rels, 'profs', w.profs, 'orgs', w.orgs, 'at', w.updated_at,
    'used', (select count(*) from zu_chars c where c.world_id = w.id),
    'users', (select count(*) from acc_worlds aw join accounts a on a.id = aw.account where aw.world_id = w.id and regexp_replace(a.ckey, '^[^-]+-', '') ~ '^me(_|$)')) order by w.id), '[]') from zu_worlds w);
end $$;
create or replace function public.zu_world_orgs(wid bigint, og jsonb) returns boolean      -- 소속 목록 (관리자만)
language plpgsql security definer set search_path = public as $$
begin
  if not _is_admin(_me()) then raise exception 'not admin'; end if;
  if og is null or jsonb_typeof(og) <> 'array' then raise exception 'bad orgs'; end if;
  update zu_worlds set orgs = (select coalesce(jsonb_agg(v order by i), '[]') from (
      select distinct on (lower(left(trim(e), 40))) left(trim(e), 40) v, i from jsonb_array_elements_text(og) with ordinality t(e, i)
      where trim(e) <> '' order by lower(left(trim(e), 40)), i) s), updated_at = now()
    where id = wid;
  return found;
end $$;
create or replace function public._world_profs(wid bigint) returns jsonb     -- 관리자가 적은 프로필 + 주인이 공유한 소개 (같은 아이디면 관리자 것)
language sql stable security definer set search_path = public as $$
  with adm as (select coalesce((select profs from zu_worlds where id = wid), '[]') j),
  sh as (select jsonb_build_object('h', a.handle, 'name', coalesce(nullif(p.name, ''), a.name, ''), 'age', p.age, 'prof', p.prof, 'calls', p.calls, 'org', p.org, 'shared', true) x
         from acc_profs p join accounts a on a.id = p.account
         where p.share and _acc_world(p.account) = wid
           and not exists (select 1 from jsonb_array_elements((select j from adm)) e where lower(e->>'h') = lower(a.handle)))
  select (select j from adm) || coalesce((select jsonb_agg(x) from sh), '[]')
$$;
create or replace function public.zz_prof_get(ck text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('world', _acc_world(a.id), 'share', coalesce(p.share, false), 'name', coalesce(p.name, ''), 'age', coalesce(p.age, ''), 'prof', coalesce(p.prof, ''), 'calls', coalesce(p.calls, ''),
    'org', coalesce(p.org, ''), 'orgs', coalesce((select orgs from zu_worlds where id = _acc_world(a.id)), '[]'))
  from accounts a left join acc_profs p on p.account = a.id where a.owner = _me() and a.ckey = ck
$$;
create or replace function public.zz_prof_org(ck text, og text) returns boolean        -- 내 계정 소속 고르기 (그 세계관의 소속 목록 안에서만)
language plpgsql security definer set search_path = public as $$
declare a uuid; v text := left(trim(coalesce(og, '')), 40);
begin
  select id into a from accounts where owner = _me() and ckey = ck;
  if a is null then raise exception 'no account'; end if;
  if v <> '' and not exists (select 1 from zu_worlds w, jsonb_array_elements_text(w.orgs) e where w.id = _acc_world(a) and e = v) then raise exception 'no such org'; end if;
  insert into acc_profs (account, org) values (a, v) on conflict (account) do update set org = excluded.org, updated_at = now();
  return true;
end $$;
create or replace function public.zz_world_people(wid bigint) returns jsonb   -- 이 세계관을 쓰는 사람만 볼 수 있음
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from accounts a where a.owner = _me() and _acc_world(a.id) = wid) and not _is_admin(_me()) then raise exception 'not in world'; end if;
  return jsonb_build_object('name', (select name from zu_worlds where id = wid), 'orgs', (select orgs from zu_worlds where id = wid), 'people', _world_profs(wid));
end $$;
create or replace function public.zu_work_worlds() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id::text, jsonb_build_object('name', name, 'text', text, 'rels', rels, 'orgs', orgs, 'profs', _world_profs(id))), '{}') from zu_worlds
$$;
create or replace function public.bot_worlds(k text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := bot_owner(k);
begin
  if o is null then raise exception 'bad key'; end if;
  return (select coalesce(jsonb_object_agg(a.ckey, jsonb_build_object('name', z.name, 'text', z.text, 'rels', z.rels, 'orgs', z.orgs, 'profs', _world_profs(z.id), 'handle', a.handle)), '{}')
          from acc_worlds w join accounts a on a.id = w.account join zu_worlds z on z.id = w.world_id where a.owner = o);
end $$;
revoke all on function public._world_profs(bigint) from public, anon, authenticated;
revoke all on function public.zu_world_orgs(bigint, jsonb), public.zz_prof_org(text, text) from public, anon;
grant execute on function public.zu_world_orgs(bigint, jsonb), public.zz_prof_org(text, text) to authenticated;
revoke all on function public.zu_work_worlds() from public, anon, authenticated;
grant execute on function public.zu_work_worlds() to service_role;

-- ---------------------------------------------------------------- 팔로우 규칙을 서버 한곳에서 (t · cotalk · zzunsta 숫자가 똑같게)
--   ① 같은 사람의 계정끼리(나 ↔ 내 캐릭터)는 서로 팔로우  ② 캐릭터는 자기를 팔로우한 사람을 바로 맞팔 (수락된 팔로우만)
create or replace function public._is_char_ck(ck text) returns boolean
language sql immutable as $$ select not (regexp_replace(coalesce(ck, ''), '^[^-]+-', '') ~ '^me(_|$)') $$;
create or replace function public._fol_auto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 2 then return new; end if;
  if tg_table_name = 'accounts' then
    insert into follows (follower, followee, status)
      select new.id, b.id, 'ok' from accounts b where b.owner = new.owner and b.id <> new.id
      union all select b.id, new.id, 'ok' from accounts b where b.owner = new.owner and b.id <> new.id
    on conflict (follower, followee) do update set status = 'ok';
  elsif new.status = 'ok' and exists (select 1 from accounts where id = new.followee and _is_char_ck(ckey)) then
    insert into follows (follower, followee, status) values (new.followee, new.follower, 'ok')
    on conflict (follower, followee) do update set status = 'ok';
  end if;
  return new;
end $$;
drop trigger if exists acc_fol_auto on public.accounts;
create trigger acc_fol_auto after insert on public.accounts for each row execute function public._fol_auto();
drop trigger if exists fol_auto on public.follows;
create trigger fol_auto after insert or update of status on public.follows for each row execute function public._fol_auto();
revoke all on function public._fol_auto() from public, anon, authenticated;
-- 예전 것도 맞춰 둠 (한 번만 해도 되고 여러 번 해도 같음)
insert into public.follows (follower, followee, status)
  select a.id, b.id, 'ok' from public.accounts a join public.accounts b on a.owner = b.owner and a.id <> b.id
on conflict (follower, followee) do update set status = 'ok';
insert into public.follows (follower, followee, status)
  select f.followee, f.follower, 'ok' from public.follows f join public.accounts c on c.id = f.followee
  where f.status = 'ok' and public._is_char_ck(c.ckey)
on conflict (follower, followee) do update set status = 'ok';
-- 팔로워 · 팔로잉 목록 (비공개 계정은 맞팔인 사람 · 주인만)
create or replace function public.zz_fl(aid uuid, w text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o uuid := _me(); ow uuid := acc_owner(aid);
begin
  if ow is null then raise exception 'no account'; end if;
  if (select private from accounts where id = aid) and not (ow = o or (can_see(o, ow) and can_see(ow, o))) then raise exception 'private'; end if;
  -- mutual: 서로 팔로우인지 (아니면 목록 위쪽에 '맞팔 아님' 으로)
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'fid', hexid(x.owner), 'mine', x.owner = o, 'ckey', x.ckey, 'handle', x.handle, 'name', x.name,
                  'photo', x.photo, 'site', x.site, 'mutual', x.mutual) order by x.mutual, x.at desc), '[]')
          from (select a.*, f.created_at at, exists(select 1 from follows g where g.status = 'ok'
                  and g.follower = case when w = 'ing' then a.id else aid end and g.followee = case when w = 'ing' then aid else a.id end) mutual
                from follows f join accounts a on a.id = case when w = 'ing' then f.followee else f.follower end
                where f.status = 'ok' and (case when w = 'ing' then f.follower else f.followee end) = aid) x);
end $$;
revoke all on function public.zz_fl(uuid, text) from public, anon;
grant execute on function public.zz_fl(uuid, text) to authenticated;

-- 새로 만든 함수가 바로 보이게 (API 함수 목록 새로고침)
-- 바뀐 게 있는지만 아주 작게 알려 줌 (앱 · 캐릭터 일꾼이 큰 zz_state 를 자꾸 받지 않게 → 서버 전송량 절약)
create or replace function public.zz_ver() returns text
language sql stable security definer set search_path = public as $$
  select concat_ws('|',
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from posts),
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from comments),
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from dms),
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from likes),
    (select count(*) from comment_likes),
    (select count(*) || ':' || count(*) filter (where status = 'ok') from follows),
    (select count(*) from accounts),
    (select coalesce(max(updated_at)::text, '') from acc_profs))
$$;
revoke all on function public.zz_ver() from public, anon;
grant execute on function public.zz_ver() to authenticated;
notify pgrst, 'reload schema';

-- 이미 이어진 사람들도 한 번 전부 맞팔로
do $$ begin
  perform _mesh(x.a, x.b) from (select distinct least(acc_owner(f.follower), acc_owner(f.followee)) a, greatest(acc_owner(f.follower), acc_owner(f.followee)) b from follows f) x
   where x.a is not null and x.b is not null and x.a <> x.b;
end $$;
