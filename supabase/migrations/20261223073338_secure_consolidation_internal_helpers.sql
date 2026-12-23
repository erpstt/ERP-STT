-- Restrict two internal consolidation helpers; no financial data or function body changes.
-- Guard the reviewed baseline and preserve every non-ACL pg_proc attribute/dependency.
do $consolidation_helper_acl$
declare
  target record;
  routine pg_catalog.pg_proc;
  prior jsonb := '[]'::jsonb;
  saved jsonb;
  dependencies jsonb;
  remaining_acl jsonb;
  current_acl jsonb;
  acl_count bigint;
  distinct_grantees bigint;
  acl_reviewed boolean;
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  perform pg_catalog.set_config('statement_timeout','30s',true);
  for target in
    select * from (values
      ('public.consolidation_holding_subsidiary_id()', '8262550a1ee5e27c85f6cf2b9b6bbe84', 'bigint', 0,
       null::text[]),
      ('public.consolidation_translation_adjustment(bigint,character varying,bigint,bigint,numeric,numeric,numeric,numeric)',
       'f3ddba723f882b815b73f7aa019ae866', 'numeric', 8,
       array['p_holding','p_period','p_from','p_to','p_assets','p_liabilities','p_equity','p_period_result'])
    ) reviewed(signature,body_md5,result_type,argument_count,argument_names)
  loop
    select p.* into routine from pg_catalog.pg_proc p
      where p.oid=pg_catalog.to_regprocedure(target.signature);
    if not found or routine.proowner is distinct from 'postgres'::pg_catalog.regrole
       or routine.prolang is distinct from (select l.oid from pg_catalog.pg_language l where l.lanname='sql')
       or routine.prokind<>'f' or not routine.prosecdef or routine.provolatile<>'s'
       or routine.proretset or routine.proisstrict or routine.proleakproof or routine.proparallel<>'u'
       or routine.prorettype is distinct from target.result_type::pg_catalog.regtype
       or routine.pronargs<>target.argument_count or routine.pronargdefaults<>0
       or routine.proargnames is distinct from target.argument_names
       or routine.proconfig is distinct from array['search_path=public, pg_temp']
       or pg_catalog.md5(routine.prosrc) is distinct from target.body_md5 then
      raise exception using errcode='55000',message='Reviewed consolidation helper metadata changed; inspect before applying ACL changes.';
    end if;

    select count(*),count(distinct a.grantee),
      bool_and(a.grantor=routine.proowner and a.privilege_type='EXECUTE' and not a.is_grantable
        and a.grantee in (0::oid,'postgres'::pg_catalog.regrole,'anon'::pg_catalog.regrole,
                         'authenticated'::pg_catalog.regrole,'service_role'::pg_catalog.regrole))
      into acl_count,distinct_grantees,acl_reviewed
      from pg_catalog.aclexplode(routine.proacl) a;
    if acl_count<>5 or distinct_grantees<>5 or acl_reviewed is distinct from true
       or not pg_catalog.has_function_privilege('anon',routine.oid,'EXECUTE')
       or not pg_catalog.has_function_privilege('authenticated',routine.oid,'EXECUTE')
       or not pg_catalog.has_function_privilege('service_role',routine.oid,'EXECUTE')
       or not pg_catalog.has_function_privilege('postgres',routine.oid,'EXECUTE') then
      raise exception using errcode='55000',message='Reviewed consolidation helper ACL changed; inspect before applying ACL changes.';
    end if;

    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a)
      order by a.grantee,a.grantor,a.privilege_type,a.is_grantable),'[]'::jsonb)
      into remaining_acl from pg_catalog.aclexplode(routine.proacl) a
      where a.grantee not in (0::oid,'anon'::pg_catalog.regrole,'authenticated'::pg_catalog.regrole);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(d)
      order by d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype),'[]'::jsonb)
      into dependencies from pg_catalog.pg_depend d
      where (d.classid='pg_catalog.pg_proc'::pg_catalog.regclass and d.objid=routine.oid)
         or (d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass and d.refobjid=routine.oid);
    prior:=prior||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'oid',routine.oid,'metadata',pg_catalog.to_jsonb(routine)-'proacl',
      'remaining_acl',remaining_acl,'dependencies',dependencies));
  end loop;

  revoke execute on function public.consolidation_holding_subsidiary_id()
    from public,anon,authenticated;
  revoke execute on function public.consolidation_translation_adjustment(
    bigint,character varying,bigint,bigint,numeric,numeric,numeric,numeric)
    from public,anon,authenticated;

  for saved in select value from pg_catalog.jsonb_array_elements(prior)
  loop
    select p.* into routine from pg_catalog.pg_proc p where p.oid=(saved->>'oid')::oid;
    if not found or pg_catalog.to_jsonb(routine)-'proacl' is distinct from saved->'metadata' then
      raise exception using errcode='55000',message='Consolidation helper non-ACL metadata changed unexpectedly.';
    end if;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a)
      order by a.grantee,a.grantor,a.privilege_type,a.is_grantable),'[]'::jsonb)
      into current_acl from pg_catalog.aclexplode(routine.proacl) a;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(d)
      order by d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype),'[]'::jsonb)
      into dependencies from pg_catalog.pg_depend d
      where (d.classid='pg_catalog.pg_proc'::pg_catalog.regclass and d.objid=routine.oid)
         or (d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass and d.refobjid=routine.oid);
    if current_acl is distinct from saved->'remaining_acl'
       or dependencies is distinct from saved->'dependencies'
       or pg_catalog.has_function_privilege('anon',routine.oid,'EXECUTE')
       or pg_catalog.has_function_privilege('authenticated',routine.oid,'EXECUTE')
       or not pg_catalog.has_function_privilege('service_role',routine.oid,'EXECUTE')
       or not pg_catalog.has_function_privilege('postgres',routine.oid,'EXECUTE') then
      raise exception using errcode='55000',message='Consolidation helper ACL/dependency postcondition failed.';
    end if;
  end loop;
end
$consolidation_helper_acl$;
