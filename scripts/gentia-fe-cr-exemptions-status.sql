alter table gentia_fe_cr.documents
  add column hacienda_status text,
  add column hacienda_message text,
  add column hacienda_checked_at timestamptz;

create function public.gentia_fe_cr_transaction_documents(p_kind text,p_id bigint,p_original boolean default false)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=gentia_fe_cr.company(); eligible boolean; original_id bigint; snapshot jsonb;
begin
 perform gentia_fe_cr.source_permission(p_kind,'view');
 select x.eligible and st.code in ('APROBADO','CONTABILIZADO') into eligible
 from gentia_fe_cr.sources x join public."transaction" t on t.transaction_id=x.transaction_id and t.subsidiary_id=sid
 join public.status st using (status_id)
 where x.subsidiary_id=sid and x.kind=p_kind and x.id=p_id;
 if not found then raise exception using errcode='42501',message='La transacción no pertenece a la sociedad activa.';end if;
 if p_original then
  if not eligible then return null;end if;
  if p_kind='credit' then select invoice_id into original_id from public.credit_note where cn_id=p_id;
  elsif p_kind='debit' then select invoice_id into original_id from public.debit_note where dn_id=p_id;
  else return null;end if;
  select jsonb_build_object('detalle',coalesce(jsonb_agg(jsonb_build_object(
    'codigoCabys',line->'codigoCabys','impuesto',line->'impuesto'
  )),'[]')) into snapshot
  from gentia_fe_cr.documents d
  cross join lateral jsonb_array_elements(d.payload->'detalle') line
  where d.subsidiary_id=sid and d.source_kind='sale' and d.source_id=original_id and d.state='accepted'
  group by d.id;
  return snapshot;
 end if;
 return jsonb_build_object('eligible',eligible,'documents',coalesce((
  select jsonb_agg(jsonb_build_object('id',d.id,'type',d.document_type,'state',d.state,
    'consecutivo',d.consecutivo,'haciendaStatus',d.hacienda_status,'haciendaMessage',d.hacienda_message,
    'checkedAt',d.hacienda_checked_at,'available',d.provider_id is not null) order by d.created_at desc)
  from gentia_fe_cr.documents d where d.subsidiary_id=sid and d.source_kind=p_kind and d.source_id=p_id
 ),'[]'));
end $$;
revoke all on function public.gentia_fe_cr_transaction_documents(text,bigint,boolean) from public,anon;
grant execute on function public.gentia_fe_cr_transaction_documents(text,bigint,boolean) to authenticated;

create function public.gentia_fe_cr_record_hacienda(p_id uuid,p_state text,p_status text,p_message text)
returns jsonb language sql security definer set search_path=pg_catalog,public,pg_temp as $$
 update gentia_fe_cr.documents
 set state=p_state,hacienda_status=left(p_status,100),hacienda_message=left(p_message,2000),hacienda_checked_at=now()
 where id=p_id and provider_id is not null
   and (state not in ('accepted','rejected') or state=p_state)
   and p_state in ('queued','processing','pending','signing','polling','accepted','rejected','error','sent','received')
 returning jsonb_build_object('state',state,'haciendaStatus',hacienda_status,
  'haciendaMessage',hacienda_message,'checkedAt',hacienda_checked_at);
$$;
revoke all on function public.gentia_fe_cr_record_hacienda(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.gentia_fe_cr_record_hacienda(uuid,text,text,text) to service_role;
