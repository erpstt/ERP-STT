-- Preserve supplied CSV rates in canonical identity and validated posting.
DO $patch$
declare definition text; needle text; replacement text;
begin
 definition:=pg_get_functiondef('journal_csv_private.canonical_rows(jsonb)'::regprocedure);
 definition:=replace(replace(definition,$a$x-'tipo_cambio'-'pais_servicio'$a$,$a$x-'pais_servicio'$a$),$a$else x-'tipo_cambio'end$a$,$a$else x end$a$);
 execute definition;
 definition:=pg_get_functiondef('journal_csv_private.build_batch(jsonb,bigint)'::regprocedure);
 needle:='quote:=banking_csv_private.check_rate(currency,local_currency,d);';
 replacement:=$rate$
 if exists(select 1 from jsonb_array_elements(grp.items)x where nullif(btrim(x->>'tipo_cambio'),'') is not null) then
  if exists(select 1 from jsonb_array_elements(grp.items)x where coalesce(btrim(x->>'tipo_cambio'),'') !~ '^[0-9]{1,12}(\.[0-9]{1,10})?$') then
   raise exception using errcode='22023',message='tipo_cambio: indique una tasa positiva con punto decimal y hasta diez decimales en todas las lineas del asiento.';
  end if;
  if exists(select 1 from jsonb_array_elements(grp.items)x where (x->>'tipo_cambio')::numeric<=0) then
   raise exception using errcode='22023',message='tipo_cambio debe ser mayor que cero.';
  end if;
  if (select count(distinct (x->>'tipo_cambio')::numeric) from jsonb_array_elements(grp.items)x)<>1 then
   raise exception using errcode='22023',message='tipo_cambio debe ser igual en todas las lineas del asiento.';
  end if;
  if currency=local_currency and (first_row->>'tipo_cambio')::numeric<>1 then
   raise exception using errcode='22023',message='tipo_cambio debe ser 1 para la moneda local.';
  end if;
  quote:=jsonb_build_object('exchangeRate',(first_row->>'tipo_cambio')::numeric::text,'rateSource','CSV','rateDate',null);
 else
  quote:=banking_csv_private.check_rate(currency,local_currency,d);
 end if;
 $rate$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'CSV rate source changed';end if;
 execute replace(definition,needle,replacement);
end $patch$;
