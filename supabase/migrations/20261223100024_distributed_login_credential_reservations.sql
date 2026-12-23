-- M01: server-only credential reservations. No Auth/user/business rows.
do $m01_credential_reservations$
begin
 if current_user<>'postgres'or to_regnamespace('public')is null or exists(select 1 from unnest(array['anon','authenticated','service_role'])r(name)where not exists(select 1 from pg_roles where rolname=r.name))then raise exception 'Unexpected credential-limit migration environment.';end if;
 if to_regnamespace('login_credential_private')is not null or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname in('security_reserve_login_credential_attempt','security_finish_login_credential_attempt'))then raise exception 'Credential-limit objects already exist; migration must not replay.';end if;
 perform set_config('lock_timeout','5s',true);perform set_config('statement_timeout','60s',true);
create schema login_credential_private;
revoke all on schema login_credential_private from public,anon,authenticated,service_role;

create table login_credential_private.state(
 singleton boolean primary key default true check(singleton),
 event_seq bigint not null default 0 check(event_seq>=0),
 pair_count integer not null default 0 check(pair_count between 0 and 10000),
 ip_count integer not null default 0 check(ip_count between 0 and 10000),
 reservation_count integer not null default 0 check(reservation_count between 0 and 50000)
);
insert into login_credential_private.state(singleton)values(true);
create table login_credential_private.buckets(
 kind text not null check(kind in('PAIR','IP')),
 digest text not null check(digest~'^[0-9a-f]{64}$'),
 blocked_until timestamptz not null default '-infinity',
 expires_at timestamptz not null,
 primary key(kind,digest)
);
create table login_credential_private.reservations(
 request_id uuid primary key,
 pair_digest text not null check(pair_digest~'^[0-9a-f]{64}$'),
 ip_digest text check(ip_digest~'^[0-9a-f]{64}$'),
 created_at timestamptz not null,
 lease_until timestamptz not null,
 expires_at timestamptz not null,
 cutoff bigint not null check(cutoff>=0),
 status text not null check(status in('PENDING','FAILED','SUCCEEDED','EXPIRED')),
 failure_seq bigint,
 failure_at timestamptz,
 failure_until timestamptz,
 pair_cleared boolean not null default false,
 check(lease_until>created_at and expires_at>lease_until),
 check((status in('FAILED','EXPIRED')and failure_seq is not null and failure_at is not null and failure_until is not null)
  or(status in('PENDING','SUCCEEDED')and failure_seq is null and failure_at is null and failure_until is null))
);
create index login_pending_due on login_credential_private.reservations(lease_until,request_id)where status='PENDING';
create index login_reservation_expiry on login_credential_private.reservations(expires_at,request_id);
create index login_pending_pair on login_credential_private.reservations(pair_digest,lease_until)where status='PENDING';
create index login_pending_ip on login_credential_private.reservations(ip_digest,lease_until)where status='PENDING'and ip_digest is not null;
create index login_failure_pair on login_credential_private.reservations(pair_digest,failure_until,failure_seq)where status in('FAILED','EXPIRED')and not pair_cleared;
create index login_failure_ip on login_credential_private.reservations(ip_digest,failure_until)where status in('FAILED','EXPIRED')and ip_digest is not null;
create index login_pair_children on login_credential_private.reservations(pair_digest);
create index login_ip_children on login_credential_private.reservations(ip_digest)where ip_digest is not null;
create index login_bucket_expiry on login_credential_private.buckets(kind,expires_at,digest);

-- Helpers are private and are called only under the public RPCs' common lock.
create function login_credential_private.fail_attempt(rid uuid,occurred timestamptz,observed timestamptz,expired boolean)returns void
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare r login_credential_private.reservations;seq bigint;n integer;
begin
 select *into r from login_credential_private.reservations where request_id=rid and status='PENDING';if not found then return;end if;
 update login_credential_private.state set event_seq=event_seq+1 where singleton returning event_seq into seq;
 update login_credential_private.reservations set status=case when expired then'EXPIRED'else'FAILED'end,failure_seq=seq,failure_at=occurred,failure_until=occurred+interval'900 seconds'where request_id=rid;
 select count(*)into n from(select 1 from login_credential_private.reservations where pair_digest=r.pair_digest and status in('FAILED','EXPIRED')and not pair_cleared and failure_until>observed limit 5)x;
 if n>=5 then update login_credential_private.buckets set blocked_until=greatest(blocked_until,occurred+interval'900 seconds')where kind='PAIR'and digest=r.pair_digest;end if;
 if r.ip_digest is not null then
  select count(*)into n from(select 1 from login_credential_private.reservations where ip_digest=r.ip_digest and status in('FAILED','EXPIRED')and failure_until>observed limit 100)x;
  if n>=100 then update login_credential_private.buckets set blocked_until=greatest(blocked_until,occurred+interval'900 seconds')where kind='IP'and digest=r.ip_digest;end if;
 end if;
end$$;

create function login_credential_private.cleanup(observed timestamptz)returns void
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare due record;removed integer;k text;
begin
 for due in select request_id,lease_until from login_credential_private.reservations where status='PENDING'and lease_until<=observed order by lease_until,request_id limit 32 loop
  perform login_credential_private.fail_attempt(due.request_id,due.lease_until,observed,true);
 end loop;
 delete from login_credential_private.reservations where request_id in(select request_id from login_credential_private.reservations where expires_at<=observed order by expires_at,request_id limit 32);
 get diagnostics removed=row_count;
 update login_credential_private.state set reservation_count=reservation_count-removed where singleton;
 foreach k in array array['PAIR','IP']loop
  with candidates as materialized(
   select kind,digest from login_credential_private.buckets where kind=k and expires_at<=observed order by expires_at,digest limit 32
  )delete from login_credential_private.buckets b using candidates c where b.kind=c.kind and b.digest=c.digest and b.blocked_until<=observed
   and not exists(select 1 from login_credential_private.reservations r where(k='PAIR'and r.pair_digest=b.digest)or(k='IP'and r.ip_digest=b.digest));
  get diagnostics removed=row_count;
  update login_credential_private.state set pair_count=pair_count-case when k='PAIR'then removed else 0 end,ip_count=ip_count-case when k='IP'then removed else 0 end where singleton;
 end loop;
end$$;

create function login_credential_private.expire_keys(pair_key text,ip_key text,observed timestamptz)returns void
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare r record;
begin
 for r in select request_id,lease_until from login_credential_private.reservations where pair_digest=pair_key and status='PENDING'and lease_until<=observed order by lease_until,request_id limit 5 loop
  perform login_credential_private.fail_attempt(r.request_id,r.lease_until,observed,true);
 end loop;
 if ip_key is not null then
  for r in select request_id,lease_until from login_credential_private.reservations where ip_digest=ip_key and status='PENDING'and lease_until<=observed order by lease_until,request_id limit 100 loop
   perform login_credential_private.fail_attempt(r.request_id,r.lease_until,observed,true);
  end loop;
 end if;
end$$;

create function public.security_reserve_login_credential_attempt(p_request_id uuid,p_pair_digest text,p_ip_digest text default null)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare observed timestamptz;r login_credential_private.reservations;s login_credential_private.state;pair_exists boolean;ip_exists boolean;until_time timestamptz;pending_until timestamptz;n integer;
begin
 if p_request_id is null or p_pair_digest is null or p_pair_digest!~'^[0-9a-f]{64}$'or(p_ip_digest is not null and p_ip_digest!~'^[0-9a-f]{64}$')then raise exception using errcode='22023',message='Invalid credential reservation.';end if;
 -- Fixed namespaced transaction lock: never held across the Auth HTTP request.
 if not pg_try_advisory_xact_lock(190227,1)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','busy');end if;
 if not exists(select 1 from login_credential_private.state where singleton)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','rejected');end if;
 observed:=clock_timestamp();perform login_credential_private.cleanup(observed);perform login_credential_private.expire_keys(p_pair_digest,p_ip_digest,observed);
 select *into r from login_credential_private.reservations where request_id=p_request_id;
 if found then
  if r.pair_digest=p_pair_digest and r.ip_digest is not distinct from p_ip_digest and r.status='PENDING'and r.lease_until>observed then return jsonb_build_object('version',1,'requestId',p_request_id,'status','reserved');end if;
  return jsonb_build_object('version',1,'requestId',p_request_id,'status','rejected');
 end if;
 select max(blocked_until)into until_time from login_credential_private.buckets where(kind='PAIR'and digest=p_pair_digest)or(p_ip_digest is not null and kind='IP'and digest=p_ip_digest);
 if until_time>observed then return jsonb_build_object('version',1,'requestId',p_request_id,'status','limited','retryAfterSeconds',greatest(1,least(900,ceil(extract(epoch from until_time-observed))::integer)));end if;
 select count(*)into n from(
  (select 1 from login_credential_private.reservations where pair_digest=p_pair_digest and status='PENDING'and lease_until>observed limit 5)
  union all(select 1 from login_credential_private.reservations where pair_digest=p_pair_digest and status in('FAILED','EXPIRED')and not pair_cleared and failure_until>observed limit 5)
 )x;
 if n>=5 then
  select min(lease_until)into pending_until from login_credential_private.reservations where pair_digest=p_pair_digest and status='PENDING'and lease_until>observed;
  return jsonb_build_object('version',1,'requestId',p_request_id,'status','limited','retryAfterSeconds',greatest(1,least(900,ceil(extract(epoch from coalesce(pending_until,observed+interval'900 seconds')-observed))::integer)));
 end if;
 if p_ip_digest is not null then
  select count(*)into n from(
   (select 1 from login_credential_private.reservations where ip_digest=p_ip_digest and status='PENDING'and lease_until>observed limit 100)
   union all(select 1 from login_credential_private.reservations where ip_digest=p_ip_digest and status in('FAILED','EXPIRED')and failure_until>observed limit 100)
  )x;
  if n>=100 then
   select min(lease_until)into pending_until from login_credential_private.reservations where ip_digest=p_ip_digest and status='PENDING'and lease_until>observed;
   return jsonb_build_object('version',1,'requestId',p_request_id,'status','limited','retryAfterSeconds',greatest(1,least(900,ceil(extract(epoch from coalesce(pending_until,observed+interval'900 seconds')-observed))::integer)));
  end if;
 end if;
 select *into s from login_credential_private.state where singleton;
 pair_exists:=exists(select 1 from login_credential_private.buckets where kind='PAIR'and digest=p_pair_digest);
 ip_exists:=p_ip_digest is null or exists(select 1 from login_credential_private.buckets where kind='IP'and digest=p_ip_digest);
 if s.reservation_count>=50000 or(not pair_exists and s.pair_count>=10000)or(not ip_exists and s.ip_count>=10000)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','limited','retryAfterSeconds',60);end if;
 insert into login_credential_private.buckets(kind,digest,expires_at)values('PAIR',p_pair_digest,observed+interval'1020 seconds')on conflict(kind,digest)do update set expires_at=greatest(login_credential_private.buckets.expires_at,excluded.expires_at);
 if p_ip_digest is not null then insert into login_credential_private.buckets(kind,digest,expires_at)values('IP',p_ip_digest,observed+interval'1020 seconds')on conflict(kind,digest)do update set expires_at=greatest(login_credential_private.buckets.expires_at,excluded.expires_at);end if;
 insert into login_credential_private.reservations(request_id,pair_digest,ip_digest,created_at,lease_until,expires_at,cutoff,status)values(p_request_id,p_pair_digest,p_ip_digest,observed,observed+interval'120 seconds',observed+interval'1020 seconds',s.event_seq,'PENDING');
 update login_credential_private.state set pair_count=pair_count+case when pair_exists then 0 else 1 end,ip_count=ip_count+case when ip_exists then 0 else 1 end,reservation_count=reservation_count+1 where singleton;
 return jsonb_build_object('version',1,'requestId',p_request_id,'status','reserved');
end$$;

create function public.security_finish_login_credential_attempt(p_request_id uuid,p_success boolean)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare observed timestamptz;r login_credential_private.reservations;
begin
 if p_request_id is null or p_success is null then raise exception using errcode='22023',message='Invalid credential completion.';end if;
 if not pg_try_advisory_xact_lock(190227,1)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','busy');end if;
 if not exists(select 1 from login_credential_private.state where singleton)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','rejected');end if;
 observed:=clock_timestamp();perform login_credential_private.cleanup(observed);
 select *into r from login_credential_private.reservations where request_id=p_request_id;if not found then return jsonb_build_object('version',1,'requestId',p_request_id,'status','rejected');end if;
 perform login_credential_private.expire_keys(r.pair_digest,r.ip_digest,observed);
 select *into r from login_credential_private.reservations where request_id=p_request_id;
 if(r.status='SUCCEEDED'and p_success)or(r.status='FAILED'and not p_success)then return jsonb_build_object('version',1,'requestId',p_request_id,'status','accepted');end if;
 if r.status<>'PENDING'or r.lease_until<=observed then return jsonb_build_object('version',1,'requestId',p_request_id,'status','rejected');end if;
 if p_success then
  -- The partial index excludes cleared history retained for IP/idempotence.
  update login_credential_private.reservations set pair_cleared=true where request_id in(
   select request_id from login_credential_private.reservations where pair_digest=r.pair_digest and status in('FAILED','EXPIRED')and not pair_cleared and failure_until>observed and failure_seq<=r.cutoff order by failure_seq limit 5);
  update login_credential_private.reservations set status='SUCCEEDED'where request_id=p_request_id;
  if not exists(select 1 from login_credential_private.reservations where pair_digest=r.pair_digest and status in('FAILED','EXPIRED')and not pair_cleared and failure_until>observed)then update login_credential_private.buckets set blocked_until='-infinity'where kind='PAIR'and digest=r.pair_digest;end if;
 else perform login_credential_private.fail_attempt(p_request_id,observed,observed,false);
 end if;
 return jsonb_build_object('version',1,'requestId',p_request_id,'status','accepted');
end$$;

alter table login_credential_private.state enable row level security;
alter table login_credential_private.state force row level security;
alter table login_credential_private.buckets enable row level security;
alter table login_credential_private.buckets force row level security;
alter table login_credential_private.reservations enable row level security;
alter table login_credential_private.reservations force row level security;
revoke all on all tables in schema login_credential_private from public,anon,authenticated,service_role;
revoke all on all functions in schema login_credential_private from public,anon,authenticated,service_role;
alter function public.security_reserve_login_credential_attempt(uuid,text,text)owner to postgres;
alter function public.security_finish_login_credential_attempt(uuid,boolean)owner to postgres;
revoke all on function public.security_reserve_login_credential_attempt(uuid,text,text),public.security_finish_login_credential_attempt(uuid,boolean)from public,anon,authenticated,service_role;
grant execute on function public.security_reserve_login_credential_attempt(uuid,text,text),public.security_finish_login_credential_attempt(uuid,boolean)to service_role;
-- Abort the entire single statement if inherited default ACLs or any later
-- edit leaves a broader surface. Never change global default privileges here.
if not exists(select 1 from pg_namespace n join pg_roles o on o.oid=n.nspowner where n.nspname='login_credential_private'and o.rolname='postgres')
 or exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner)))a where n.nspname='login_credential_private'and(a.grantee<>n.nspowner or a.grantor<>n.nspowner or a.is_grantable))
 or exists(select 1 from pg_namespace n where n.nspname='login_credential_private'and exists(
  select e.privilege_type from aclexplode(acldefault('n',n.nspowner))e where e.grantee=n.nspowner
  except select a.privilege_type from aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner)))a where a.grantee=n.nspowner))
then raise exception 'Unexpected credential-limit schema privileges.';end if;
if(select count(*)from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='login_credential_private'and c.relkind='r')<>3
 or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_roles o on o.oid=c.relowner where n.nspname='login_credential_private'and c.relkind='r'and(o.rolname<>'postgres'or not c.relrowsecurity or not c.relforcerowsecurity))
 or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner)))a where n.nspname='login_credential_private'and c.relkind='r'and(a.grantee<>c.relowner or a.grantor<>c.relowner or a.is_grantable))
 or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='login_credential_private'and c.relkind='r'and exists(
  select e.privilege_type from aclexplode(acldefault('r',c.relowner))e where e.grantee=c.relowner
  except select a.privilege_type from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner)))a where a.grantee=c.relowner))
 or exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='login_credential_private')
then raise exception 'Unexpected credential-limit table protections.';end if;
if(select count(*)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='login_credential_private')<>3
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_roles o on o.oid=p.proowner where n.nspname='login_credential_private'and(o.rolname<>'postgres'or p.prosecdef or p.proconfig is distinct from array['search_path=pg_catalog, public, pg_temp']))
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where n.nspname='login_credential_private'and(a.grantee<>p.proowner or a.grantor<>p.proowner or a.is_grantable))
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='login_credential_private'and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where a.grantee=p.proowner and a.privilege_type='EXECUTE'))
then raise exception 'Unexpected credential-limit helper privileges.';end if;
if exists(
 select 1 from pg_proc p join pg_roles o on o.oid=p.proowner
 where p.oid in('public.security_reserve_login_credential_attempt(uuid,text,text)'::regprocedure,'public.security_finish_login_credential_attempt(uuid,boolean)'::regprocedure)
 and(o.rolname<>'postgres'or not p.prosecdef or p.provolatile<>'v'or p.proconfig is distinct from array['search_path=pg_catalog, public, pg_temp']
  or(select count(*)from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))))<>2
  or(select count(distinct a.grantee)from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a)<>2
  or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where a.privilege_type<>'EXECUTE'or a.grantor<>p.proowner or a.is_grantable or not(a.grantee=p.proowner or a.grantee=(select oid from pg_roles where rolname='service_role')))
  or not has_function_privilege('service_role',p.oid,'EXECUTE')or has_function_privilege('anon',p.oid,'EXECUTE')or has_function_privilege('authenticated',p.oid,'EXECUTE'))
 )then raise exception 'Unexpected credential-limit public RPC privileges.';end if;
if exists(select 1 from unnest(array['anon','authenticated','service_role'])r(name)where has_schema_privilege(r.name,'login_credential_private','USAGE')or has_schema_privilege(r.name,'login_credential_private','CREATE'))
 or(select count(*)from login_credential_private.state)<>1
 or not exists(select 1 from login_credential_private.state where singleton and event_seq=0 and pair_count=0 and ip_count=0 and reservation_count=0)
 or exists(select 1 from login_credential_private.buckets)or exists(select 1 from login_credential_private.reservations)
then raise exception 'Unexpected credential-limit initial state.';end if;
notify pgrst,'reload schema';
end
$m01_credential_reservations$;
