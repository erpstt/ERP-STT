set local lock_timeout='5s';set local statement_timeout='60s';
-- Keep original six-decimal balances/applications for exact settlement tests.
do $patch$
declare definition text:=pg_get_functiondef('dominican_fiscal_private.report_source(bigint,text,text)'::regprocedure);
 markers text[]:=array[$m$'amount',round(p.amount*rate*100),$m$,$m$'due',round(greatest(due,0)*rate*100),$m$];
 replacements text[]:=array[$r$'amount',round(p.amount*rate*100),'nativeAmount',p.amount::text,$r$,$r$'due',round(greatest(due,0)*rate*100),'nativeDue',greatest(due,0)::text,$r$];i int;
begin
 for i in 1..array_length(markers,1) loop
  if position(markers[i] in definition)=0 then raise exception 'La consulta de pagos no coincide con la versión esperada: %',i;end if;
  definition:=replace(definition,markers[i],replacements[i]);
 end loop;
 execute definition;
end $patch$;
notify pgrst,'reload schema';
