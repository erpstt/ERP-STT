-- Keep voided or unposted sales invoices out of billing reversal candidates.
-- This private predicate is shared by both candidate lists and the locked write guard.
create function pending_invoice_private.billable_invoice(p_invoice_id bigint)
returns boolean language sql stable security definer
set search_path=pg_catalog,public,pg_temp as $eligible$
 select exists(
  select 1 from public.invoice i
  join public."transaction" t on t.transaction_id=i.transaction_id
  join public.status s on s.status_id=t.status_id
  join public.journal j on j.journal_id=i.journal_id
  where i.invoice_id=p_invoice_id and i.voided_at is null
   and upper(coalesce(s.code,''))not in('ANULADO','CANCELADO','VOIDED','CANCELLED')
   and upper(coalesce(j.status,''))='CONTABILIZADO'
   and t.subsidiary_id=i.subsidiary_id and j.subsidiary_id=i.subsidiary_id
 );
$eligible$;
revoke all on function pending_invoice_private.billable_invoice(bigint) from public,anon,authenticated,service_role;

do $patch$
declare target text;body text;needle text;replacement text;
begin
 needle:='from invoice i join customers c using(customer_id)where ';
 replacement:='from invoice i join customers c using(customer_id)where pending_invoice_private.billable_invoice(i.invoice_id) and ';
 foreach target in array array[
 'public.pending_invoice_reversal_options_before_opening_pending(bigint,date)',
 'pending_invoice_private.opening_pending_invoice_reversal_options(bigint,date)'
 ]loop
  body:=pg_get_functiondef(target::regprocedure);
  if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then
   raise exception 'Unexpected invoice candidate definition: %',target;
  end if;
  execute replace(body,needle,replacement);
 end loop;
 -- The established guard already locks the invoice and checks customer,
 -- company, month, historical FX, available amount and prior applications.
 -- Check lifecycle after that lock so a stale browser selection cannot post.
 target:='public.pending_invoice_validate_billing_limit(bigint,bigint,bigint,date,numeric,numeric,bigint)';
 body:=pg_get_functiondef(target::regprocedure);
 needle:=$old$if not found then raise exception 'La factura seleccionada no existe.';end if;$old$;
 replacement:=needle||$new$
  if not pending_invoice_private.billable_invoice(p_invoice_id) then
   raise exception using errcode='55000',
    message='La factura seleccionada está anulada o no está contabilizada. Actualice la lista y seleccione una factura vigente.';
  end if;
 $new$;
 if (length(body)-length(replace(body,needle,'')))/length(needle)<>1 then
  raise exception 'Unexpected billing validation definition';
 end if;
 execute replace(body,needle,replacement);
end
$patch$;
notify pgrst,'reload schema';
