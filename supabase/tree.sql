-- 粒子圣诞树：兑换码与礼物
-- 在 Supabase 控制台 → SQL Editor 里整段运行。可以重复运行，不会删除已有数据。
--
-- 表放在 tree schema 里（不对外暴露，前端读不到）。
-- 接口函数放在 public schema、以 tree_ 开头，只有 service_role 能调用：
-- Cloudflare Pages Functions 用 secret key 调用它们，浏览器永远不直接连数据库。

create extension if not exists pgcrypto with schema extensions;
create schema if not exists tree;
revoke all on schema tree from public, anon, authenticated;

create table if not exists tree.codes (
  code        text primary key check (code ~ '^TREE[A-HJKMNP-Z2-9]{8}$'),
  batch       text not null default '',
  status      text not null default 'unused' check (status in ('unused', 'used', 'void')),
  gift_id     text,
  note        text not null default '',          -- 备注：买家、订单号等，随便写
  created_at  timestamptz not null default now(),
  used_at     timestamptz
);

create table if not exists tree.gifts (
  id            text primary key check (id ~ '^[a-hjkmnp-z2-9]{10}$'),
  code          text not null unique references tree.codes(code),
  to_name       text not null,
  msg           text not null default '',
  letter        text not null default '',
  from_name     text not null default '',
  manage_hash   text not null,
  status        text not null default 'ok' check (status in ('ok', 'hidden')),   -- hidden = 违规下架
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  first_opened  timestamptz
);

create table if not exists tree.attempts (
  ip_key  text not null,
  at      timestamptz not null default now()
);
create index if not exists attempts_ip_at on tree.attempts (ip_key, at);

-- 有效期、可用次数、发货（2026-12 加入；旧数据按“永久有效、可用 1 次”处理）
alter table tree.codes add column if not exists max_uses   int not null default 1;
alter table tree.codes add column if not exists used_count int not null default 0;
alter table tree.codes add column if not exists expires_at timestamptz;     -- 空 = 永久有效
alter table tree.codes add column if not exists shipped_at timestamptz;     -- 空 = 还没发给买家
do $$ begin
  alter table tree.codes add constraint codes_max_uses_range check (max_uses between 1 and 100);
exception when duplicate_object then null; end $$;
update tree.codes c set used_count = (select count(*) from tree.gifts g where g.code = c.code)
 where c.used_count = 0 and c.status = 'used';
-- 一个码可以生成多份礼物
alter table tree.gifts drop constraint if exists gifts_code_key;
create index if not exists gifts_code on tree.gifts (code);

alter table tree.codes    enable row level security;
alter table tree.gifts    enable row level security;
alter table tree.attempts enable row level security;
revoke all on all tables in schema tree from public, anon, authenticated;

-- 同一个 IP 60 秒内输错 10 次就先停一停（只有输错才计数）。返回还要等的秒数，0 = 可以试
create or replace function tree.wait_seconds(p_ip text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_misses int; v_oldest timestamptz;
begin
  select count(*), min(at) into v_misses, v_oldest
    from tree.attempts where ip_key = p_ip and at > now() - interval '60 seconds';
  if v_misses < 10 then return 0; end if;
  return greatest(1, ceil(extract(epoch from (v_oldest + interval '60 seconds' - now())))::int);
end $$;

create or replace function tree.record_miss(p_ip text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into tree.attempts (ip_key) values (p_ip);
  delete from tree.attempts where at < now() - interval '1 day';
end $$;
revoke all on function tree.wait_seconds(text), tree.record_miss(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 兑换并创建礼物。核对、计数和创建在同一个事务里，次数不会超用。
-- 返回 {"result":"ok","id","remaining"}
--      {"result":"used","id"}        只能用 1 次的码已经用过：换上新管理密钥（= 找回管理页）
--      {"result":"used_up","uses"}   多次码的次数用完了
--      {"result":"expired"}          过期了
--      {"result":"bad_code"} / {"result":"rate_limited","retry_after":秒}
-- ---------------------------------------------------------------------------
create or replace function public.tree_create_gift(
  p_code text, p_ip text, p_id text, p_manage_hash text,
  p_to text, p_msg text, p_letter text, p_from text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  tree.codes%rowtype;
  v_wait int := tree.wait_seconds(p_ip);
begin
  if v_wait > 0 then return jsonb_build_object('result', 'rate_limited', 'retry_after', v_wait); end if;

  select * into v_row from tree.codes where code = p_code for update;

  if not found or v_row.status = 'void' then
    perform tree.record_miss(p_ip);
    return jsonb_build_object('result', 'bad_code');
  end if;

  if v_row.used_count >= v_row.max_uses then
    if v_row.max_uses = 1 then
      -- 只能用 1 次的码再输一次 = 找回管理页：换上新的管理密钥，旧链接失效；内容不动
      update tree.gifts set manage_hash = p_manage_hash where id = v_row.gift_id;
      return jsonb_build_object('result', 'used', 'id', v_row.gift_id);
    end if;
    return jsonb_build_object('result', 'used_up', 'uses', v_row.max_uses);
  end if;

  if v_row.expires_at is not null and v_row.expires_at <= now() then
    return jsonb_build_object('result', 'expired');
  end if;

  insert into tree.gifts (id, code, to_name, msg, letter, from_name, manage_hash)
    values (p_id, p_code, p_to, coalesce(p_msg, ''), coalesce(p_letter, ''), coalesce(p_from, ''), p_manage_hash);
  update tree.codes
     set used_count = used_count + 1,
         status = case when used_count + 1 >= max_uses then 'used' else 'unused' end,
         gift_id = coalesce(gift_id, p_id),
         used_at = now()
   where code = p_code;
  return jsonb_build_object('result', 'ok', 'id', p_id, 'remaining', v_row.max_uses - v_row.used_count - 1);
end $$;

-- ---------------------------------------------------------------------------
-- 找回管理页：先列出这个码生成过的礼物，再为选中的那份换一个新的管理密钥。
-- 过期的码也能找回；作废的码不能。输错同样计入限流。
-- ---------------------------------------------------------------------------
create or replace function public.tree_recover_list(p_code text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_wait int := tree.wait_seconds(p_ip); v_row tree.codes%rowtype;
begin
  if v_wait > 0 then return jsonb_build_object('result', 'rate_limited', 'retry_after', v_wait); end if;
  select * into v_row from tree.codes where code = p_code;
  if not found or v_row.status = 'void' then
    perform tree.record_miss(p_ip);
    return jsonb_build_object('result', 'bad_code');
  end if;
  return jsonb_build_object('result', 'ok', 'uses', v_row.max_uses, 'used', v_row.used_count, 'gifts',
    coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'to', g.to_name, 'createdAt', g.created_at) order by g.created_at)
                from tree.gifts g where g.code = p_code and g.status = 'ok'), '[]'::jsonb));
end $$;

create or replace function public.tree_recover_gift(p_code text, p_ip text, p_id text, p_manage_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_wait int := tree.wait_seconds(p_ip);
begin
  if v_wait > 0 then return jsonb_build_object('result', 'rate_limited', 'retry_after', v_wait); end if;
  update tree.gifts g set manage_hash = p_manage_hash
   where g.id = p_id and g.code = p_code and g.status = 'ok'
     and exists (select 1 from tree.codes c where c.code = p_code and c.status <> 'void');
  if not found then
    perform tree.record_miss(p_ip);
    return jsonb_build_object('result', 'bad_code');
  end if;
  return jsonb_build_object('result', 'ok', 'id', p_id);
end $$;

-- 收礼人打开：返回内容，第一次打开时记下时间。没有或已下架返回 null。
create or replace function public.tree_read_gift(p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v tree.gifts%rowtype;
begin
  update tree.gifts set first_opened = coalesce(first_opened, now())
    where id = p_id and status = 'ok' returning * into v;
  if not found then return null; end if;
  return jsonb_build_object('to', v.to_name, 'msg', v.msg, 'letter', v.letter, 'from', v.from_name);
end $$;

-- 送礼人的管理页：密钥对上才返回，不算“已打开”。
create or replace function public.tree_manage_gift(p_id text, p_manage_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v tree.gifts%rowtype;
begin
  select * into v from tree.gifts where id = p_id and status = 'ok' and manage_hash = p_manage_hash;
  if not found then return null; end if;
  return jsonb_build_object('to', v.to_name, 'msg', v.msg, 'letter', v.letter, 'from', v.from_name,
                            'firstOpened', v.first_opened);
end $$;

-- 送礼人修改祝福。
create or replace function public.tree_update_gift(
  p_id text, p_manage_hash text, p_to text, p_msg text, p_letter text, p_from text
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update tree.gifts
     set to_name = p_to, msg = coalesce(p_msg, ''), letter = coalesce(p_letter, ''),
         from_name = coalesce(p_from, ''), updated_at = now()
   where id = p_id and status = 'ok' and manage_hash = p_manage_hash;
  return found;
end $$;

-- 生成兑换码：select * from public.tree_make_codes('2026-12-闲鱼', 20);
-- 返回 TREE-XXXX-XXXX 格式，复制发给买家即可。
create or replace function public.tree_make_codes(p_batch text, p_count int) returns setof text
language plpgsql security definer set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  v_bytes bytea;
  v_made int := 0;
  i int;
begin
  if p_count < 1 or p_count > 1000 then raise exception '一次生成 1 到 1000 个'; end if;
  while v_made < p_count loop
    v_code := 'TREE';
    v_bytes := extensions.gen_random_bytes(16);
    i := 0;
    while length(v_code) < 12 and i < 16 loop
      if get_byte(v_bytes, i) < 248 then             -- 248 = 31 × 8，避免取模偏差
        v_code := v_code || substr(v_alphabet, get_byte(v_bytes, i) % 31 + 1, 1);
      end if;
      i := i + 1;
    end loop;
    continue when length(v_code) < 12;
    insert into tree.codes (code, batch) values (v_code, coalesce(p_batch, '')) on conflict do nothing;
    if found then
      v_made := v_made + 1;
      return next substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4) || '-' || substr(v_code, 9, 4);
    end if;
  end loop;
end $$;

-- 只有服务端（service_role / secret key）能调用这些函数
revoke all on function public.tree_create_gift(text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.tree_read_gift(text)                                       from public, anon, authenticated;
revoke all on function public.tree_manage_gift(text, text)                               from public, anon, authenticated;
revoke all on function public.tree_update_gift(text, text, text, text, text, text)       from public, anon, authenticated;
revoke all on function public.tree_make_codes(text, int)                                 from public, anon, authenticated;
revoke all on function public.tree_recover_list(text, text)                              from public, anon, authenticated;
revoke all on function public.tree_recover_gift(text, text, text, text)                  from public, anon, authenticated;
grant execute on function public.tree_create_gift(text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.tree_read_gift(text)                                     to service_role;
grant execute on function public.tree_manage_gift(text, text)                             to service_role;
grant execute on function public.tree_update_gift(text, text, text, text, text, text)     to service_role;
grant execute on function public.tree_make_codes(text, int)                               to service_role;
grant execute on function public.tree_recover_list(text, text)                            to service_role;
grant execute on function public.tree_recover_gift(text, text, text, text)                to service_role;

-- 控制台里方便查看的视图（同样只有 service_role 能读）
drop view if exists tree.overview;
create view tree.overview with (security_invoker = true) as
  select c.code, c.batch, c.status as code_status, c.used_count, c.max_uses, c.expires_at, c.shipped_at, c.note, c.used_at,
         g.id as gift_id, g.to_name, g.from_name, g.status as gift_status, g.first_opened
    from tree.codes c left join tree.gifts g on g.code = c.code
   order by c.created_at desc, g.created_at;
revoke all on tree.overview from public, anon, authenticated;
