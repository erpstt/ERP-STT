alter table sales_invoice_private.void_events add column support_id bigint references public.journal_support(support_id);
create function public.void_sales_invoice(p_invoice_id bigint,p_reason text,p_support jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $f$
declare sid bigint;i public.invoice;existing jsonb;new_id bigint;result jsonb;new_file jsonb;
begin
 sid:=sales_invoice_private.access('edit');
 perform sales_invoice_private.editable(p_invoice_id);
 select * into i from public.invoice where invoice_id=p_invoice_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='Factura fuera de la empresa activa.';end if;
 if jsonb_typeof(p_support) is distinct from 'object' or p_support->>'support_type' is distinct from 'Archivo'
 or p_support?'support_id' or nullif(btrim(p_support->>'file_name'),'') is null or length(p_support->>'file_name')>250
 then raise exception using errcode='22023',message='Seleccione un archivo de respaldo valido.';end if;
 select coalesce(jsonb_agg(jsonb_build_object('support_id',s.support_id)),'[]'::jsonb) into existing
 from public.journal_support s where s.journal_id=i.journal_id;
 new_file:=jsonb_build_object('support_type','Archivo','display_name','Respaldo de anulacion - '||(p_support->>'file_name'),
 'file_name',p_support->>'file_name','mime_type',p_support->>'mime_type','file_size',p_support->'file_size','file_data',p_support->>'file_data');
 -- Persist the new file using the existing size/content validation. Keep every earlier support.
 perform sales_invoice_private.supports(i.journal_id,existing||jsonb_build_array(new_file));
 select s.support_id into new_id from public.journal_support s where s.journal_id=i.journal_id
 and not exists(select 1 from jsonb_array_elements(existing)x where (x->>'support_id')::bigint=s.support_id)
 order by s.support_id desc limit 1;
 if new_id is null then raise exception using errcode='55000',message='No se pudo registrar el respaldo.';end if;
 result:=public.void_sales_invoice(p_invoice_id,p_reason);
 update sales_invoice_private.void_events set support_id=new_id where invoice_id=p_invoice_id;
 return result||jsonb_build_object('supportId',new_id);
end $f$;
revoke all on function public.void_sales_invoice(bigint,text,jsonb) from public,anon;
grant execute on function public.void_sales_invoice(bigint,text,jsonb) to authenticated;

