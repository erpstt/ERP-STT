set local lock_timeout='5s';set local statement_timeout='60s';
-- E32 identification exception uses total including taxes. B02 keeps the
-- conventional 607 base threshold. Referenced notes are checked on report.
do $patch$
declare definition text:=pg_get_functiondef('public.dominican_fiscal_capture(text,text,bigint,jsonb,bigint,bigint)'::regprocedure);
 marker text:=$m$if not ((p_data->>'format'='607') and (p_data->>'ncf' like 'B02%' or p_data->>'modifiedNcf' like 'B02%') and (p_data->>'goods')::numeric+(p_data->>'services')::numeric<25000000 and p_data->>'identityType'='0' and p_data->>'identity'='') and$m$;
 replacement text:=$r$if not coalesce((p_data->>'format'='607' and p_data->>'identityType'='0' and p_data->>'identity'='' and (((p_data->>'ncf' like 'B02%' or p_data->>'modifiedNcf' like 'B02%') and (p_data->>'goods')::numeric+(p_data->>'services')::numeric<25000000) or ((p_data->>'ncf' like 'E32%' or p_data->>'modifiedNcf' like 'E32%') and (p_data->>'goods')::numeric+(p_data->>'services')::numeric+(p_data->>'itbis')::numeric+(p_data->>'selectiveTax')::numeric+(p_data->>'otherTax')::numeric+(p_data->>'legalTip')::numeric<25000000))),false) and$r$;
begin
 if position(marker in definition)=0 then raise exception 'La excepción de consumo no coincide con la versión esperada.';end if;
 execute replace(definition,marker,replacement);
end $patch$;
do $patch$
declare definition text:=pg_get_functiondef('dominican_fiscal_private.report_source(bigint,text,text)'::regprocedure);
 markers text[]:=array[
 'original_date date;',
 'original_date:=null;',
 $m$select oc.data->>'ncf',i.date into original_ncf,original_date$m$,
 $m$'originalDate',original_date));$m$
 ];
 replacements text[]:=array[
 'original_date date;original_total numeric;original_base numeric;',
 'original_date:=null;original_total:=null;original_base:=null;',
 $r$select oc.data->>'ncf',i.date,round(i.amount*case when (select currency_code from public.currencies where currency_id=i.currency_id)='DOP' then 1 when i.exchange_rate>0 then i.exchange_rate else null end*100),(oc.data->>'goods')::numeric+(oc.data->>'services')::numeric into original_ncf,original_date,original_total,original_base$r$,
 $r$'originalDate',original_date,'originalTotal',original_total,'originalBase',original_base));$r$
 ];i int;
begin
 for i in 1..array_length(markers,1) loop
  if position(markers[i] in definition)=0 then raise exception 'La consulta fiscal no coincide con la versión esperada: %',i;end if;
  definition:=replace(definition,markers[i],replacements[i]);
 end loop;
 execute definition;
end $patch$;
notify pgrst,'reload schema';
