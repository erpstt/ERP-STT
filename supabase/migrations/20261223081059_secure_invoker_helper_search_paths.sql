-- Pin six reviewed SECURITY INVOKER helpers. No routine bodies, ACLs or data change.
-- Explicit pg_temp last keeps caller-created temporary catalog names after pg_catalog.
do $reviewed_helper_search_paths$
declare
  target record;
  routine pg_catalog.pg_proc;
  prior jsonb := '[]'::jsonb;
  saved jsonb;
  dependencies jsonb;
  attachments jsonb;
  acl_count bigint;
  distinct_grantees bigint;
  reviewed_acl boolean;
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  perform pg_catalog.set_config('statement_timeout','30s',true);
  for target in
    select * from (values
      ('public.app_session_id()', '51166d30ef44e1a494b352a377d73def', 'sql', 'text', 's', null::text[], false),
      ('public.audit_request_ip()', 'be4625f8d4af2f94a4dcbda3edee181c', 'plpgsql', 'inet', 's', null::text[], false),
      ('public.audit_primary_key(regclass,jsonb)', '071cc7e20b559582309340948fd0de77', 'sql', 'text', 's', array['target','row_data'], false),
      ('public.reject_audit_mutation()', '30fdf2f474971e35a7f426477ae5153e', 'plpgsql', 'trigger', 'v', null::text[], false),
      ('public.reject_audit_truncate()', '29ad1752960289d024bb59add2388df4', 'plpgsql', 'trigger', 'v', null::text[], false),
      ('public.scheduled_report_cutoff(text,timestamp with time zone)', '243a267dd758d3e7b49a7459a757b160', 'sql', 'date', 's', array['p_rule','p_occurrence'], true)
    ) reviewed(signature,body_md5,language_name,result_type,volatility,argument_names,service_only)
  loop
    select p.* into routine from pg_catalog.pg_proc p
      where p.oid=pg_catalog.to_regprocedure(target.signature);
    if not found or routine.proowner is distinct from 'postgres'::pg_catalog.regrole
       or routine.prolang is distinct from (select l.oid from pg_catalog.pg_language l where l.lanname=target.language_name)
       or routine.prokind<>'f' or routine.prosecdef or routine.provolatile::text<>target.volatility
       or routine.proretset or routine.proisstrict or routine.proleakproof or routine.proparallel<>'u'
       or routine.prorettype is distinct from target.result_type::pg_catalog.regtype
       or routine.procost<>100 or routine.prorows<>0 or routine.prosupport<>0
       or routine.provariadic<>0 or routine.protrftypes is not null
       or routine.pronargdefaults<>0 or routine.proargdefaults is not null
       or routine.proargnames is distinct from target.argument_names
       or routine.proargmodes is not null or routine.proallargtypes is not null
       or routine.probin is not null or routine.prosqlbody is not null
       or routine.proconfig is not null
       or pg_catalog.md5(routine.prosrc) is distinct from target.body_md5
       or exists(select 1 from pg_catalog.pg_depend d
          where d.classid='pg_catalog.pg_proc'::pg_catalog.regclass and d.objid=routine.oid
            and d.refclassid='pg_catalog.pg_extension'::pg_catalog.regclass and d.deptype='e') then
      raise exception using errcode='55000',message='Reviewed helper metadata changed; inspect before fixing search paths.';
    end if;

    select count(*),count(distinct a.grantee),
      bool_and(a.grantor=routine.proowner and a.privilege_type='EXECUTE' and not a.is_grantable
        and (a.grantee in ('postgres'::pg_catalog.regrole,'service_role'::pg_catalog.regrole)
          or (not target.service_only and a.grantee in (0::oid,'anon'::pg_catalog.regrole,'authenticated'::pg_catalog.regrole))))
      into acl_count,distinct_grantees,reviewed_acl
      from pg_catalog.aclexplode(routine.proacl) a;
    if acl_count<>(case when target.service_only then 2 else 5 end)
       or distinct_grantees<>acl_count or reviewed_acl is distinct from true then
      raise exception using errcode='55000',message='Reviewed helper ACL changed; inspect before fixing search paths.';
    end if;

    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(d)
      order by d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype),'[]'::jsonb)
      into dependencies from pg_catalog.pg_depend d
      where (d.classid='pg_catalog.pg_proc'::pg_catalog.regclass and d.objid=routine.oid)
         or (d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass and d.refobjid=routine.oid);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.oid),'[]'::jsonb)
      into attachments from pg_catalog.pg_trigger t where t.tgfoid=routine.oid;
    prior:=prior||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'oid',routine.oid,'metadata',pg_catalog.to_jsonb(routine)-'proconfig',
      'dependencies',dependencies,'triggers',attachments));
  end loop;

  alter function public.app_session_id() set search_path=pg_catalog,pg_temp;
  alter function public.audit_request_ip() set search_path=pg_catalog,pg_temp;
  alter function public.audit_primary_key(regclass,jsonb) set search_path=pg_catalog,pg_temp;
  alter function public.reject_audit_mutation() set search_path=pg_catalog,pg_temp;
  alter function public.reject_audit_truncate() set search_path=pg_catalog,pg_temp;
  alter function public.scheduled_report_cutoff(text,timestamp with time zone) set search_path=pg_catalog,pg_temp;

  for saved in select value from pg_catalog.jsonb_array_elements(prior)
  loop
    select p.* into routine from pg_catalog.pg_proc p where p.oid=(saved->>'oid')::oid;
    if not found or pg_catalog.to_jsonb(routine)-'proconfig' is distinct from saved->'metadata'
       or routine.proconfig is distinct from array['search_path=pg_catalog, pg_temp'] then
      raise exception using errcode='55000',message='Helper config-only postcondition failed.';
    end if;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(d)
      order by d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype),'[]'::jsonb)
      into dependencies from pg_catalog.pg_depend d
      where (d.classid='pg_catalog.pg_proc'::pg_catalog.regclass and d.objid=routine.oid)
         or (d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass and d.refobjid=routine.oid);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.oid),'[]'::jsonb)
      into attachments from pg_catalog.pg_trigger t where t.tgfoid=routine.oid;
    if dependencies is distinct from saved->'dependencies'
       or attachments is distinct from saved->'triggers' then
      raise exception using errcode='55000',message='Helper dependency/trigger postcondition failed.';
    end if;
  end loop;
end
$reviewed_helper_search_paths$;
