-- Optional finance approver; the existing company ACL, revision and audit remain authoritative.
set local lock_timeout='5s';
alter table public.subsidiaries add column finance_approver_user_id bigint references public.users(user_id) on delete set null;
comment on column public.subsidiaries.finance_approver_user_id is 'Aprobador de Finanzas: usuario activo autorizado en la subsidiaria.';

do $patch$
declare definition text;marker text;
begin
 definition:=pg_get_functiondef('organization_master_private.meta(text)'::regprocedure);
 marker:='(''subsidiaries'',''subsidiaries'',''subsidiary_id'',null,array[';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Unexpected subsidiary metadata';end if;
 execute replace(definition,marker,marker||'''finance_approver_user_id'',');
 definition:=pg_get_functiondef('company_master_private.save(text,jsonb,bigint)'::regprocedure);
 marker:='array[''default_up_approver_id'',''tax_supervisor_user_id'']';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Unexpected approver validation';end if;
 definition:=replace(definition,marker,'array[''default_up_approver_id'',''tax_supervisor_user_id'',''finance_approver_user_id'']');
 marker:='or data->>''tax_supervisor_user_id''is not null)';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Unexpected new-company approver validation';end if;
 definition:=replace(definition,marker,'or data->>''tax_supervisor_user_id''is not null or data->>''finance_approver_user_id''is not null)');
 execute definition;
end
$patch$;
notify pgrst,'reload schema';
