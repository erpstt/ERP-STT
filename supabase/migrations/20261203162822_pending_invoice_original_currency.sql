-- Presentation and input currency only. Existing posting, source locks,
-- billing ceilings, period checks, supports and historical FX delegates remain authoritative.
set local lock_timeout='5s';
set local statement_timeout='60s';
-- Reversal headers/lines use the original currency; the primary ledger uses
-- local amounts. Compare each against the frozen reversal snapshot.
create or replace function pending_invoice_private.check_journal(id bigint) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j public.journal; r public.pending_invoice_reversal; debits numeric; credits numeric; debit_original numeric; credit_original numeric; expected_local numeric;
begin
 select * into j from public.journal where journal_id=id and subsidiary_id=asset_posting_private.identity();
 if not found or j.transaction_id is null or j.status<>'CONTABILIZADO' or not asset_posting_private.finite(j.total_debit) or j.total_debit<=0 or abs(j.total_debit-j.total_credit)>.005 then raise exception using errcode='55000',message='No se confirmó un asiento equilibrado.';end if;
 select * into r from public.pending_invoice_reversal where reversal_journal_id=id;
 if found then
  if not asset_posting_private.finite(r.reversed_local) or not asset_posting_private.finite(r.reversed_foreign) or r.reversed_local<=0 or r.reversed_foreign<=0 or abs(j.total_debit-r.reversed_foreign)>.000001 then raise exception using errcode='55000',message='El asiento no concilia en moneda original.';end if;
  expected_local:=r.reversed_local;
 else expected_local:=j.total_debit;end if;
 select sum(debit_amount),sum(credit_amount),sum(debit_fx),sum(credit_fx) into debits,credits,debit_original,credit_original from public.gl_impact where transaction_id=j.transaction_id;
 if not asset_posting_private.finite(debits) or not asset_posting_private.finite(credits) or abs(debits-credits)>.005 or abs(debits-expected_local)>.005 then raise exception using errcode='55000',message='El mayor no corresponde al asiento en moneda local.';end if;
 if r.reversal_id is not null and(not asset_posting_private.finite(debit_original) or not asset_posting_private.finite(credit_original) or abs(debit_original-r.reversed_foreign)>.000001 or abs(credit_original-r.reversed_foreign)>.000001)then raise exception using errcode='55000',message='El mayor no concilia en moneda original.';end if;
end$$;
create function pending_invoice_private.original_amounts(p_id bigint,p_sid bigint)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare v record; c public.currencies; lc public.currencies;
begin
 if p_id<0 then
  select currency_id,historical_exchange_rate rate,initial_local,initial_foreign,reversed_local,reversed_foreign,balance_local,balance_foreign into v
  from public.opening_pending_invoice_items where id=-p_id and subsidiary_id=p_sid;
 else
  select coalesce(r.currency_id,j.currency_id) currency_id,coalesce(r.historical_exchange_rate,j.exchange_rate) rate,
   j.pending_initial_local initial_local,j.pending_initial_foreign initial_foreign,j.pending_reversed_local reversed_local,
   j.pending_reversed_foreign reversed_foreign,j.pending_balance_local balance_local,j.pending_balance_foreign balance_foreign into v
  from public.journal j left join public.pending_invoice_reclassification_items r on r.reclassification_journal_id=j.journal_id
  where j.journal_id=p_id and j.subsidiary_id=p_sid;
 end if;
 if not found then raise exception using errcode='42501',message='Pendiente no disponible.';end if;
 select * into c from public.currencies where currency_id=v.currency_id;
 select m.* into lc from public.subsidiaries s join public.currencies m on m.currency_id=s.currency_id where s.subsidiary_id=p_sid;
 return jsonb_build_object('originalCurrencyId',v.currency_id,'originalCurrencyCode',c.currency_code,'localCurrencyCode',lc.currency_code,
  'historicalExchangeRate',v.rate,'initialOriginal',v.initial_foreign,'reversedOriginal',v.reversed_foreign,'balanceOriginal',v.balance_foreign,
  'initialLocal',v.initial_local,'reversedLocal',v.reversed_local,'balanceLocal',v.balance_local);
end$$;
revoke all on function pending_invoice_private.original_amounts(bigint,bigint) from public,anon,authenticated,service_role;

create or replace function public.run_pending_invoice_control_report(p_filters jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_invoice_private.access('reports:accounting-reports','view'); result jsonb; decorated jsonb; groups jsonb;
 mode text:=coalesce(nullif(p_filters->>'pendingCurrencyMode',''),'LOCAL');
begin
 if mode not in('LOCAL','ORIGINAL','CONSOLIDATED') or (mode='ORIGINAL' and coalesce((p_filters->>'consolidated')::boolean,false)) then
  raise exception using errcode='22023',message='Presentación de moneda inválida.';
 end if;
 if coalesce((p_filters->>'consolidated')::boolean,false) then
  perform consolidation_private.assert_scope(to_char(coalesce(nullif(p_filters->>'dateTo','')::date,current_date),'YYYY-MM'));
 else
  if p_filters?'subsidiaryIds' and exists(select 1 from jsonb_array_elements_text(p_filters->'subsidiaryIds')x where x::bigint<>sid) then raise exception using errcode='42501',message='Active la filial que desea consultar.';end if;
  if nullif(p_filters->>'subsidiaryId','') is not null and (p_filters->>'subsidiaryId')::bigint<>sid then raise exception using errcode='42501',message='Filial no disponible.';end if;
  p_filters:=p_filters||jsonb_build_object('subsidiaryIds',jsonb_build_array(sid),'subsidiaryId',sid);
 end if;
 result:=pending_invoice_private.run_pending_invoice_control_report(p_filters);
 if mode<>'ORIGINAL' then return result;end if;
 select coalesce(jsonb_agg(r.item||s.snapshot||jsonb_build_object(
   'initial',s.snapshot->'initialOriginal','reversed',s.snapshot->'reversedOriginal','balance',s.snapshot->'balanceOriginal',
   'reversals',coalesce((select jsonb_agg(h.item||jsonb_build_object('amount',v.reversed_foreign,'amountLocal',v.reversed_local) order by h.ord)
    from jsonb_array_elements(coalesce(r.item->'reversals','[]')) with ordinality h(item,ord)
    join public.pending_invoice_reversal v on v.reversal_journal_id=(h.item->>'journalId')::bigint
     and (v.source_journal_id=(r.item->>'journal_id')::bigint or v.source_opening_pending_id=-(r.item->>'journal_id')::bigint)),'[]'::jsonb)
  )order by r.ord),'[]'::jsonb) into decorated
 from jsonb_array_elements(coalesce(result->'rows','[]'))with ordinality r(item,ord)
 cross join lateral(select pending_invoice_private.original_amounts((r.item->>'journal_id')::bigint,sid) snapshot)s;
 select coalesce(jsonb_agg(g order by g->>'currencyCode'),'[]') into groups from(
  select jsonb_build_object('currencyCode',r->>'originalCurrencyCode','initial',sum((r->>'initial')::numeric),
   'reversed',sum((r->>'reversed')::numeric),'balance',sum((r->>'balance')::numeric),
   'currentBalance',coalesce(sum((r->>'balance')::numeric)filter(where coalesce(r->>'periodType','ACTUAL')='ACTUAL'),0),
   'priorBalance',coalesce(sum((r->>'balance')::numeric)filter(where r->>'periodType'='ANTERIOR'),0))g
  from jsonb_array_elements(decorated)r group by r->>'originalCurrencyCode'
 )q;
 return result||jsonb_build_object('rows',decorated,'currencyMode','ORIGINAL','summaryByCurrency',groups,
  'summary',case when jsonb_array_length(groups)=1 then groups->0 else '{}'::jsonb end);
end$$;

create or replace function public.pending_invoice_reversal_options(p_journal_id bigint,p_reversal_date date) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=pending_invoice_private.source(p_journal_id); result jsonb; snapshot jsonb; fx record; invoices jsonb;
begin
 result:=pending_invoice_private.pending_invoice_reversal_options(p_journal_id,p_reversal_date);
 select * into fx from public.pending_invoice_reversal_source_fx(case when p_journal_id>0 then p_journal_id end,case when p_journal_id<0 then -p_journal_id end);
 snapshot:=pending_invoice_private.original_amounts(p_journal_id,sid);
 select coalesce(jsonb_agg(i||jsonb_build_object(
  'subtotalInOriginal',case when (i->>'invoiceCurrencyId')::bigint=fx.source_currency_id then (i->>'subtotalOriginal')::numeric else round((i->>'subtotal')::numeric/fx.source_historical_rate,6)end,
  'appliedInOriginal',case when (i->>'invoiceCurrencyId')::bigint=fx.source_currency_id then (i->>'appliedOriginal')::numeric else round((i->>'applied')::numeric/fx.source_historical_rate,6)end,
  'availableInOriginal',case when (i->>'invoiceCurrencyId')::bigint=fx.source_currency_id then (i->>'availableOriginal')::numeric else round((i->>'available')::numeric/fx.source_historical_rate,6)end
 )),'[]') into invoices from jsonb_array_elements(coalesce(result->'invoices','[]'))i;
 return result||jsonb_build_object('journal',coalesce(result->'journal','{}')||snapshot,'invoices',invoices);
end$$;

create or replace function public.reverse_pending_invoice_journal(p_journal_id bigint,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint; result jsonb; fx record; requested numeric; local_amount numeric; original_amount numeric;
 mode text:=coalesce(nullif(p_payload->>'amountCurrency',''),'LOCAL'); payload jsonb:=p_payload;
begin
 -- Lock and authorize the source before reading a rate or converting user input.
 sid:=pending_invoice_private.source(p_journal_id,true);
 if mode not in('LOCAL','ORIGINAL')then raise exception using errcode='22023',message='Moneda de reversión inválida.';end if;
 if mode='ORIGINAL' then
  select * into fx from public.pending_invoice_reversal_source_fx(case when p_journal_id>0 then p_journal_id end,case when p_journal_id<0 then -p_journal_id end);
  requested:=nullif(p_payload->>'amount','')::numeric;
  if requested is null or requested::text in('NaN','Infinity','-Infinity') or requested<=0 or requested<>round(requested,6) or requested>fx.source_balance_foreign then
   raise exception using errcode='22023',message='El importe en moneda original supera el saldo o no es válido.';
  end if;
  -- A final reversal consumes the exact remaining amounts in both currencies.
  local_amount:=case when requested=fx.source_balance_foreign then fx.source_balance_local else round(requested*fx.source_historical_rate,6)end;
  if local_amount<=0 or local_amount>fx.source_balance_local then raise exception using errcode='22023',message='Importe local fuera del saldo disponible.';end if;
  payload:=(p_payload-'amountCurrency')||jsonb_build_object('amount',local_amount);
 end if;
 perform pending_invoice_private.validate_payload(p_journal_id,payload);
 result:=pending_invoice_private.reverse_pending_invoice_journal(p_journal_id,payload);
 perform pending_invoice_private.check_journal((result->>'journalId')::bigint);
 select reversed_foreign into original_amount from public.pending_invoice_reversal where reversal_journal_id=(result->>'journalId')::bigint;
 if mode='ORIGINAL' and (original_amount is null or abs(original_amount-requested)>.000001) then raise exception using errcode='55000',message='El importe original no coincide con la tasa histórica del pendiente.';end if;
 if mode='ORIGINAL' then
  return result||jsonb_build_object('amountOriginal',original_amount,'remainingOriginal',fx.source_balance_foreign-original_amount,
   'originalCurrencyId',fx.source_currency_id,'historicalExchangeRate',fx.source_historical_rate,'amountCurrency','ORIGINAL');
 end if;
 return result;
end$$;
-- CREATE OR REPLACE preserves the OIDs and existing grants of the three public entry points.
create or replace function public.reverse_opening_pending_invoice(p_item_id bigint,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;mode text:=coalesce(nullif(p_payload->>'amountCurrency',''),'LOCAL');
begin
 if p_item_id is null or p_item_id<=0 then raise exception using errcode='22023',message='Origen inválido.';end if;
 if mode='ORIGINAL' then return public.reverse_pending_invoice_journal(-p_item_id,p_payload);end if;
 if mode<>'LOCAL' then raise exception using errcode='22023',message='Moneda de reversión inválida.';end if;
 perform pending_invoice_private.validate_payload(-p_item_id,p_payload);
 result:=pending_invoice_private.reverse_opening_pending_invoice(p_item_id,p_payload);
 perform pending_invoice_private.check_journal((result->>'journalId')::bigint);
 return result;
end$$;
notify pgrst,'reload schema';
