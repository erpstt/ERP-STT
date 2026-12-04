create table sales_invoice_private.void_event_supports(
 invoice_id bigint not null references sales_invoice_private.void_events(invoice_id),
 support_id bigint not null references public.journal_support(support_id),
 primary key(invoice_id,support_id)
);
revoke all on sales_invoice_private.void_event_supports from public,anon,authenticated;
insert into sales_invoice_private.void_event_supports select invoice_id,support_id from sales_invoice_private.void_events where support_id is not null;
create or replace function public.void_sales_invoice(p_invoice_id bigint,p_reason text,p_support jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $f$
declare sid bigint;i public.invoice;existing jsonb;new_id bigint;result jsonb;new_file jsonb;files jsonb;item jsonb;ids bigint[]:='{}';
begin
 sid:=sales_invoice_private.access('edit');
 perform sales_invoice_private.editable(p_invoice_id);
 select * into i from public.invoice where invoice_id=p_invoice_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='Factura fuera de la empresa activa.';end if;
 files:=case when jsonb_typeof(p_support)='object' then jsonb_build_array(p_support) else p_support end;
 if jsonb_typeof(files) is distinct from 'array' or jsonb_array_length(files) not between 1 and 3 then raise exception using errcode='22023',message='Puede adjuntar de uno a tres archivos.';end if;
 for item in select value from jsonb_array_elements(files)loop
  if jsonb_typeof(item) is distinct from 'object' or item->>'support_type' is distinct from 'Archivo'
  or item?'support_id' or nullif(btrim(item->>'file_name'),'') is null or length(item->>'file_name')>250
  then raise exception using errcode='22023',message='Seleccione archivos de respaldo validos.';end if;
  select coalesce(jsonb_agg(jsonb_build_object('support_id',s.support_id)),'[]'::jsonb) into existing from public.journal_support s where s.journal_id=i.journal_id;
  new_file:=jsonb_build_object('support_type','Archivo','display_name','Respaldo de anulacion - '||(item->>'file_name'),
  'file_name',item->>'file_name','mime_type',item->>'mime_type','file_size',item->'file_size','file_data',item->>'file_data');
  perform sales_invoice_private.supports(i.journal_id,existing||jsonb_build_array(new_file));
  select s.support_id into new_id from public.journal_support s where s.journal_id=i.journal_id and not exists(select 1 from jsonb_array_elements(existing)x where (x->>'support_id')::bigint=s.support_id) order by s.support_id desc limit 1;
  if new_id is null then raise exception using errcode='55000',message='No se pudo registrar el respaldo.';end if;
  ids:=array_append(ids,new_id);
 end loop;
 result:=public.void_sales_invoice(p_invoice_id,p_reason);
 update sales_invoice_private.void_events set support_id=ids[1] where invoice_id=p_invoice_id;
 insert into sales_invoice_private.void_event_supports select p_invoice_id,unnest(ids);
 return result||jsonb_build_object('supportId',ids[1],'supportIds',to_jsonb(ids));
end $f$;
