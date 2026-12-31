-- Only the Ecuador subsidiary's 631002 bank-transfer commission becomes
-- eligible for the existing location-only administrative correction. Its
-- source proof, active administrator, revision, audit and financial checks
-- remain unchanged. No triggers or other companies' inheritance rules change.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function journal_location_correction_private.is_ecuador_commission(p_journal_id bigint,p_account_id bigint)returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from public.journal j join public.subsidiaries s using(subsidiary_id)
  join public.chart_accounts a on a.account_id=p_account_id
  where j.journal_id=p_journal_id and s.name='TOTAL TALENT ECUADOR TOTAECUA S.A.'and a.account_number='631002'
   and(select count(*)from public.subsidiaries candidate where candidate.name='TOTAL TALENT ECUADOR TOTAECUA S.A.')=1)
$$;
revoke all on function journal_location_correction_private.is_ecuador_commission(bigint,bigint)from public,anon,authenticated,service_role;

do $patch$declare signature text;definition text;needle text:='a.account_number=''632001''';begin
 foreach signature in array array[
  'journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)',
  'public.journal_line_location_correction_options(bigint)'
 ]loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected commission eligibility boundary: %',signature;end if;
  execute replace(definition,needle,'(a.account_number=''632001''or journal_location_correction_private.is_ecuador_commission(j.journal_id,a.account_id))');
 end loop;
end$patch$;
