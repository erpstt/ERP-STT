set local lock_timeout='5s';
set local statement_timeout='60s';
lock table public.transaction_types,public.number_sequences in access exclusive mode;
do $guard$ begin
 if exists(select 1 from public.transaction_types where abbreviation='ASI_COS' or name='Costos Pendientes') then raise exception 'Costos Pendientes already exists; review configuration';end if;
end $guard$;
alter table public.transaction_types disable trigger transaction_type_boundary_guard;
insert into public.transaction_types(code,abbreviation,name,module_category,description)
select 'TT-'||lpad((coalesce(max(substring(code from '[0-9]+$')::bigint),0)+1)::text,8,'0'),'ASI_COS','Costos Pendientes','Contabilidad','Registro manual de costos pendientes.'
from public.transaction_types;
alter table public.transaction_types enable trigger transaction_type_boundary_guard;
alter table public.number_sequences disable trigger sequence_boundary_guard;
insert into public.number_sequences(scope_type,transaction_type_id,subsidiary_id,prefix,current_number,padding_length,allow_manual_update)
select 'Transacción',t.transaction_type_id,s.subsidiary_id,'ASI_COS-',0,8,false
from public.transaction_types t cross join public.subsidiaries s where t.abbreviation='ASI_COS'
on conflict(transaction_type_id,subsidiary_id) where scope_type='Transacción' do nothing;
alter table public.number_sequences enable trigger sequence_boundary_guard;
do $patch$
declare f record; body text; changed integer:=0;
begin
 for f in select p.oid,p.proname,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname,p.proname) in (
 ('public','journal_reversal_allowed_types'),('journal_csv_private','canonical_rows'),
 ('public','import_journal_csv_before_automatic_service_month'),('journal_entry_private','form_context'),
 ('journal_entry_private','form_options'),('journal_entry_private','view_detail'),('dashboard_private','events'),
 ('public','update_journal_entry'),('public','sync_journal_transaction'),
 ('sequence_security_private','runtime_manual_journal_next'),('journal_entry_private','validate_payload'),
 ('public','import_journal_csv_before_lookup_cache'),('public','automatic_journal_service_month'),
 ('public','reverse_journal_entry'))
 loop
  body:=f.definition;
  if f.proname in ('sync_journal_transaction','runtime_manual_journal_next') then
   body:=replace(body,$old$when 'Asiento Utilidades' then 'ASI_UTI'$old$,
    $new$when 'Asiento Utilidades' then 'ASI_UTI'
 when 'Costos Pendientes' then 'ASI_COS'$new$);
  else
   body:=replace(body,$old$'ASI_UTI')$old$,$new$'ASI_UTI','ASI_COS')$new$);
   if f.proname='automatic_journal_service_month' then body:=replace(body,'DIA|NOM|LIQ|UTI','DIA|NOM|LIQ|UTI|COS');end if;
  end if;
  if body=f.definition then raise exception 'Unexpected definition for %',f.oid::regprocedure;end if;
  execute body;changed:=changed+1;
 end loop;
 if changed<>14 then raise exception 'Expected 14 updated functions, found %',changed;end if;
end $patch$;
notify pgrst,'reload schema';
