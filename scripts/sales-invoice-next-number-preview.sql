create function sales_invoice_private.next_number_preview()
returns text language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $f$
declare sid bigint:=sales_invoice_private.access('create');tt bigint;seq public.number_sequences;current_value bigint;historical bigint;candidate text;attempts integer:=0;
begin
 select transaction_type_id into tt from public.transaction_types where abbreviation='FAC_VEN' order by transaction_type_id limit 1;
 if tt is null then raise exception using errcode='55000',message='Falta el tipo de transaccion FAC_VEN.';end if;
 select * into seq from public.number_sequences where scope_type='Transacción' and transaction_type_id=tt and subsidiary_id=sid;
 select coalesce(max(n),0) into historical from(
 select substring(invoice_number from '^FAC-([0-9]+)$')::bigint n from public.invoice where subsidiary_id=sid and invoice_number~'^FAC-[0-9]+$'
 union all select substring(tran_number from '^FAC-([0-9]+)$')::bigint from public."transaction" where subsidiary_id=sid and tran_number~'^FAC-[0-9]+$'
 union all select substring(journal_number from '^FAC-([0-9]+)$')::bigint from public.journal where subsidiary_id=sid and journal_number~'^FAC-[0-9]+$')h;
 if seq.sequence_id is null then seq.prefix:='FAC-';seq.suffix:=null;seq.padding_length:=8;seq.current_number:=historical;
 elsif seq.prefix='FAC-' and seq.suffix is null then seq.current_number:=greatest(seq.current_number,historical);end if;
 current_value:=seq.current_number;
 loop
  current_value:=current_value+1;attempts:=attempts+1;
  candidate:=coalesce(seq.prefix,'')||case when length(current_value::text)<seq.padding_length then lpad(current_value::text,seq.padding_length,'0')else current_value::text end||coalesce(seq.suffix,'');
  if not exists(select 1 from public."transaction" where tran_number=candidate)
  and not exists(select 1 from public.journal where journal_number=candidate)
  and not exists(select 1 from public.supplier_payment where payment_number=candidate)
  and not exists(select 1 from public.customer_payment where payment_number=candidate)
  and not exists(select 1 from public.solicitudes_pago where numero=candidate)then return candidate;end if;
  if attempts>=10000 then raise exception using errcode='55000',message='No se pudo consultar el siguiente consecutivo.';end if;
 end loop;
end $f$;
revoke all on function sales_invoice_private.next_number_preview() from public,anon,authenticated;
DO $context$
declare d text;needle text;
begin
 d:=pg_get_functiondef('public.sales_invoice_context(bigint,text)'::regprocedure);
 needle:=$n$'access',public.sales_invoice_access(),$n$;
 if(length(d)-length(replace(d,needle,'')))/length(needle)<>1 then raise exception 'Invoice context source changed';end if;
 execute replace(d,needle,needle||$n$'nextInvoiceNumber',case when p_action='create' then sales_invoice_private.next_number_preview()else null end,$n$);
end $context$;
