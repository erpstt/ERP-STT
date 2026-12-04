alter table public.invoice add column voided_at timestamptz,add column voided_by bigint,add column void_reason text;
create table sales_invoice_private.void_events(
 invoice_id bigint primary key references public.invoice(invoice_id),
 operation_txid bigint not null,
 before_invoice jsonb not null,
 before_gl jsonb not null,
 reason text not null,
 actor_id bigint not null,
 completed boolean not null default false
);
revoke all on sales_invoice_private.void_events from public,anon,authenticated;
create function sales_invoice_private.protect_void_invoice() returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $f$
declare k bigint;v public.invoice;
begin
 if tg_table_name='invoice' then
  if tg_op='INSERT' then if new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then raise exception using errcode='55000',message='Use el proceso de anulacion.';end if;return new;end if;
  if tg_op='UPDATE' and (new.voided_at,new.voided_by,new.void_reason) is distinct from (old.voided_at,old.voided_by,old.void_reason)
   and not exists(select 1 from sales_invoice_private.void_events e where e.invoice_id=old.invoice_id and e.operation_txid=txid_current() and not e.completed and e.before_invoice=to_jsonb(old)) then raise exception using errcode='55000',message='Use el proceso de anulacion.';end if;
  if old.voided_at is not null then raise exception using errcode='55000',message='La factura anulada conserva su historial y no admite cambios.';end if;
  return case when tg_op='DELETE' then old else new end;
 end if;
 if tg_table_name='journal_line' then
  if tg_op='DELETE' then k:=old.journal_id;else k:=new.journal_id;end if;
  if exists(select 1 from public.invoice where journal_id=k and voided_at is not null)then raise exception using errcode='55000',message='El asiento de una factura anulada es inmutable.';end if;
 else
  if tg_op='DELETE' then k:=old.invoice_id;else k:=new.invoice_id;end if;
  if tg_op='UPDATE' and old.invoice_id is distinct from new.invoice_id and exists(select 1 from public.invoice where invoice_id=old.invoice_id and voided_at is not null)then raise exception using errcode='55000',message='No se puede retirar detalle de una factura anulada.';end if;
  select * into v from public.invoice where invoice_id=k for update;
  if v.voided_at is not null then raise exception using errcode='55000',message='La factura anulada no admite aplicaciones, notas ni cambios de detalle.';end if;
 end if;
 return case when tg_op='DELETE' then old else new end;
end $f$;
revoke all on function sales_invoice_private.protect_void_invoice() from public,anon,authenticated;
create trigger a_protect_void_invoice before insert or update or delete on public.invoice for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.sales_invoice_line for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.sales_invoice_withholding for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.customer_payment_application for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.credit_note for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.debit_note for each row execute function sales_invoice_private.protect_void_invoice();
create trigger a_protect_void_invoice before insert or update or delete on public.journal_line for each row execute function sales_invoice_private.protect_void_invoice();
create function public.void_sales_invoice(p_invoice_id bigint,p_reason text) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $f$
declare sid bigint;i public.invoice;cancel_status bigint;
begin
 sid:=sales_invoice_private.access('edit');
 if p_reason is null or length(btrim(p_reason)) not between 10 and 1000 then raise exception using errcode='22023',message='Indique un motivo de 10 a 1000 caracteres.';end if;
 -- Reuse the established lock order and accounting/origin/period checks.
 perform sales_invoice_private.editable(p_invoice_id);
 select * into i from public.invoice where invoice_id=p_invoice_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='Factura fuera de la empresa activa.';end if;
 if i.voided_at is not null then raise exception using errcode='55000',message='La factura ya esta anulada.';end if;
 if exists(select 1 from public.customer_payment_application where invoice_id=i.invoice_id)
 or exists(select 1 from public.credit_note where invoice_id=i.invoice_id)
 or exists(select 1 from public.debit_note where invoice_id=i.invoice_id)
 or exists(select 1 from public.customer_payment_withholding where invoice_id=i.invoice_id) then raise exception using errcode='55000',message='No se puede anular una factura con pagos, retenciones de cobro o notas aplicadas.';end if;
 select status_id into cancel_status from public.status where module='Transacciones' and code='ANULADO' order by status_id limit 1;
 if cancel_status is null then raise exception using errcode='55000',message='Falta configurar el estado ANULADO.';end if;
 insert into sales_invoice_private.void_events(invoice_id,operation_txid,before_invoice,before_gl,reason,actor_id)
 values(i.invoice_id,txid_current(),to_jsonb(i),coalesce((select jsonb_agg(to_jsonb(g)) from public.gl_impact g where transaction_id=i.transaction_id),'[]'::jsonb),btrim(p_reason),public.app_user_id());
 -- Existing source/period/asset guards and row audit remain active.
 update public.journal set status='ANULADO' where journal_id=i.journal_id;
 delete from public.gl_impact where transaction_id=i.transaction_id;
 update public."transaction" set status_id=cancel_status where transaction_id=i.transaction_id;
 update public.invoice set voided_at=clock_timestamp(),voided_by=public.app_user_id(),void_reason=btrim(p_reason) where invoice_id=i.invoice_id;
 update sales_invoice_private.void_events set completed=true where invoice_id=i.invoice_id;
 return jsonb_build_object('success',true,'invoiceId',i.invoice_id,'invoiceNumber',i.invoice_number,'status','ANULADA');
end $f$;
revoke all on function public.void_sales_invoice(bigint,text) from public,anon;
grant execute on function public.void_sales_invoice(bigint,text) to authenticated;
-- Preserve document totals for history; omit voided documents from balances and reports.
DO $reports$
declare r record;d text;patched text;
begin
 for r in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname in('public','report_delivery_private') and p.proname in(
 'run_aging_report_before_original_currency_reconciliation','aging_original_currency_breakdown',
 'run_sales_transaction_report','run_intercompany_commercial_report','run_vat_declaration_report','run_settled_sales_invoice_report'))
 or (n.nspname='fx_revaluation_private' and p.proname='fx_exposures')
 or (n.nspname='customer_payment_private' and p.proname in('available','options','customer_payment_options','customer_payment_edit_options'))
 loop
  d:=pg_get_functiondef(r.oid);
  patched:=regexp_replace(d,'\m(from|join)\s+(public\.)?invoice\M(\s+)',E'\\1 (select * from public.invoice where voided_at is null)\\3','gi');
  if patched<>d then execute patched;end if;
 end loop;
end $reports$;

DO $sync$
declare d text;needle text;
begin
 d:=pg_get_functiondef('public.sync_journal_gl_impacts(bigint)'::regprocedure);
 needle:='select * into j from journal where journal_id=target_journal_id;';
 if (length(d)-length(replace(d,needle,'')))/length(needle)<>1 then raise exception 'Journal GL source changed';end if;
 execute replace(d,needle,needle||' if exists(select 1 from public.invoice where journal_id=target_journal_id and voided_at is not null)then return;end if;');
end $sync$;
DO $document$
declare d text;
begin
 d:=pg_get_functiondef('sales_invoice_private.sales_invoice_delivery_snapshot(bigint)'::regprocedure);
 if position($n$'number',i.invoice_number,$n$ in d)=0 then raise exception 'Invoice document source changed';end if;
 execute replace(d,$n$'number',i.invoice_number,$n$,$n$'number',i.invoice_number,'voidedAt',i.voided_at,'voidReason',i.void_reason,$n$);
end $document$;

