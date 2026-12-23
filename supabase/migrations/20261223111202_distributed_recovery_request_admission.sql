-- M01 recovery request admission only. No Auth, grants or user/business rows.
do $m01_recovery_request_admission$
begin
 if current_user<>'postgres'or to_regnamespace('public')is null or exists(select 1 from unnest(array['anon','authenticated','service_role'])r(name)where not exists(select 1 from pg_roles where rolname=r.name))then raise exception 'Unexpected recovery admission environment.';end if;
 if to_regnamespace('recovery_request_private')is not null or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname='security_admit_password_recovery_request')then raise exception 'Recovery admission objects already exist; migration must not replay.';end if;
 perform set_config('lock_timeout','5s',true);perform set_config('statement_timeout','60s',true);
 create schema recovery_request_private;
 revoke all on schema recovery_request_private from public,anon,authenticated,service_role;
 create table recovery_request_private.state(
  singleton boolean primary key default true check(singleton),
  bucket_count integer not null default 0 check(bucket_count between 0 and 5000),
  observed_at timestamptz not null default '-infinity' check(observed_at<>'infinity')
 );
 insert into recovery_request_private.state(singleton)values(true);
 create table recovery_request_private.buckets(
  key_digest text primary key check(key_digest~'^[0-9a-f]{64}$'),
  attempt_times timestamptz[] not null,
  expires_at timestamptz not null,
  check(array_ndims(attempt_times)=1 and array_lower(attempt_times,1)=1 and cardinality(attempt_times)between 1 and 3 and array_position(attempt_times,null)is null),
  check(attempt_times[1]>'-infinity'and attempt_times[cardinality(attempt_times)]<'infinity'),
  check((cardinality(attempt_times)<2 or attempt_times[1]<=attempt_times[2])and(cardinality(attempt_times)<3 or attempt_times[2]<=attempt_times[3])),
  check(expires_at=attempt_times[cardinality(attempt_times)]+interval'1 hour')
 );
 create index recovery_request_bucket_expiry on recovery_request_private.buckets(expires_at,key_digest);

 create function public.security_admit_password_recovery_request(p_key_digest text)returns jsonb
 language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $rpc$
 declare s recovery_request_private.state;b recovery_request_private.buckets;observed timestamptz;actual integer;removed integer;live_times timestamptz[];retry integer;oldest timestamptz;
 begin
  if p_key_digest is null or p_key_digest!~'^[0-9a-f]{64}$'then return jsonb_build_object('version',1,'keyDigest',null,'status','rejected');end if;
  if not pg_try_advisory_xact_lock(190227,2)then return jsonb_build_object('version',1,'keyDigest',p_key_digest,'status','busy');end if;
  select *into s from recovery_request_private.state where singleton for update;
  if not found then raise exception using errcode='55000',message='Recovery admission state is unavailable.';end if;
  -- Deliberate bounded global verification: at most5001 rows, never an unlimited scan.
  -- This is O(cap5000) per admission and keeps private counter drift fail closed.
  select count(*)into actual from(select 1 from recovery_request_private.buckets limit 5001)bounded_buckets;
  if s.bucket_count not between 0 and 5000 or actual>5000 or actual<>s.bucket_count or s.observed_at='infinity'then raise exception using errcode='55000',message='Recovery admission state is inconsistent.';end if;
  observed:=greatest(clock_timestamp(),s.observed_at);
  with due as materialized(select key_digest from recovery_request_private.buckets where expires_at<=observed order by expires_at,key_digest limit 32)
   delete from recovery_request_private.buckets expired using due where expired.key_digest=due.key_digest;
  get diagnostics removed=row_count;
  s.bucket_count:=s.bucket_count-removed;
  update recovery_request_private.state set bucket_count=s.bucket_count,observed_at=observed where singleton;
  select *into b from recovery_request_private.buckets where key_digest=p_key_digest;
  if found then
   if b.attempt_times[cardinality(b.attempt_times)]>observed then raise exception using errcode='55000',message='Recovery admission bucket is inconsistent.';end if;
   -- Rolling window: expire each timestamp at the inclusive left boundary.
   select coalesce(array_agg(value order by ordinal),'{}'::timestamptz[])into live_times from unnest(b.attempt_times)with ordinality t(value,ordinal)where value>observed-interval'1 hour';
   if cardinality(live_times)>=3 then
    retry:=greatest(1,least(3600,ceil(extract(epoch from(live_times[1]+interval'1 hour'-observed)))::integer));
    return jsonb_build_object('version',1,'keyDigest',p_key_digest,'status','limited','retryAfterSeconds',retry);
   end if;
   -- A requested expired bucket outside the32-row GC batch is reused in place.
   update recovery_request_private.buckets set attempt_times=array_append(live_times,observed),expires_at=observed+interval'1 hour'where key_digest=p_key_digest;
  else
   if s.bucket_count>=5000 then
    select expires_at into oldest from recovery_request_private.buckets order by expires_at,key_digest limit 1;
    retry:=greatest(1,least(3600,ceil(extract(epoch from(oldest-observed)))::integer));
    return jsonb_build_object('version',1,'keyDigest',p_key_digest,'status','limited','retryAfterSeconds',retry);
   end if;
   insert into recovery_request_private.buckets(key_digest,attempt_times,expires_at)values(p_key_digest,array[observed],observed+interval'1 hour');
   update recovery_request_private.state set bucket_count=bucket_count+1 where singleton;
  end if;
  return jsonb_build_object('version',1,'keyDigest',p_key_digest,'status','admitted');
 end $rpc$;

 alter table recovery_request_private.state enable row level security;
 alter table recovery_request_private.state force row level security;
 alter table recovery_request_private.buckets enable row level security;
 alter table recovery_request_private.buckets force row level security;
 revoke all on all tables in schema recovery_request_private from public,anon,authenticated,service_role;
 alter function public.security_admit_password_recovery_request(text)owner to postgres;
 revoke all on function public.security_admit_password_recovery_request(text)from public,anon,authenticated,service_role;
 grant execute on function public.security_admit_password_recovery_request(text)to service_role;
 -- One atomic statement includes positive owner privileges and rejects any
 -- unexpected default grantee. Global default ACLs are never changed here.
 if not exists(select 1 from pg_namespace n join pg_roles o on o.oid=n.nspowner where n.nspname='recovery_request_private'and o.rolname='postgres')
  or exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner)))a where n.nspname='recovery_request_private'and(a.grantee<>n.nspowner or a.grantor<>n.nspowner or a.is_grantable))
  or exists(select 1 from pg_namespace n where n.nspname='recovery_request_private'and exists(select e.privilege_type from aclexplode(acldefault('n',n.nspowner))e where e.grantee=n.nspowner except select a.privilege_type from aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner)))a where a.grantee=n.nspowner))
 then raise exception 'Unexpected recovery admission schema privileges.';end if;
 if(select count(*)from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='recovery_request_private'and c.relkind='r')<>2
  or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_roles o on o.oid=c.relowner where n.nspname='recovery_request_private'and c.relkind='r'and(o.rolname<>'postgres'or not c.relrowsecurity or not c.relforcerowsecurity))
  or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner)))a where n.nspname='recovery_request_private'and c.relkind='r'and(a.grantee<>c.relowner or a.grantor<>c.relowner or a.is_grantable))
  or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='recovery_request_private'and c.relkind='r'and exists(select e.privilege_type from aclexplode(acldefault('r',c.relowner))e where e.grantee=c.relowner except select a.privilege_type from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner)))a where a.grantee=c.relowner))
  or exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='recovery_request_private')
  or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='recovery_request_private')
 then raise exception 'Unexpected recovery admission table protections.';end if;
 if exists(select 1 from pg_proc p join pg_roles o on o.oid=p.proowner where p.oid='public.security_admit_password_recovery_request(text)'::regprocedure
  and(o.rolname<>'postgres'or not p.prosecdef or p.provolatile<>'v'or p.proconfig is distinct from array['search_path=pg_catalog, public, pg_temp']
   or(select count(*)from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))))<>2
   or(select count(distinct a.grantee)from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a)<>2
   or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where a.privilege_type<>'EXECUTE'or a.grantor<>p.proowner or a.is_grantable or not(a.grantee=p.proowner or a.grantee=(select oid from pg_roles where rolname='service_role')))
   or not has_function_privilege('service_role',p.oid,'EXECUTE')or has_function_privilege('anon',p.oid,'EXECUTE')or has_function_privilege('authenticated',p.oid,'EXECUTE')))
 then raise exception 'Unexpected recovery admission RPC privileges.';end if;
 if exists(select 1 from unnest(array['anon','authenticated','service_role'])r(name)where has_schema_privilege(r.name,'recovery_request_private','USAGE')or has_schema_privilege(r.name,'recovery_request_private','CREATE'))
  or(select count(*)from recovery_request_private.state)<>1
  or not exists(select 1 from recovery_request_private.state where singleton and bucket_count=0 and observed_at='-infinity')
  or exists(select 1 from recovery_request_private.buckets)
 then raise exception 'Unexpected recovery admission initial state.';end if;
 notify pgrst,'reload schema';
end
$m01_recovery_request_admission$;
