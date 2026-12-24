-- Correct only the protected postcondition for annual pending reclassification.
-- Local and original-currency snapshots remain independent accounting facts.
-- No data repair, role changes, table DDL or posting-engine replacement.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $pending_guard_migration$
declare
  v_oid oid := to_regprocedure('pending_invoice_private.check_journal(bigint)')::oid;
  v_old_hash constant text := 'ce6eac1824fd34c7e2010c17e3ec1638';
  v_new_hash constant text := '393fd7b9b3182cca2f71948673bcf79b';
  v_old_source text;
  v_current_hash text;
  v_definition text;
  v_before jsonb;
  v_after jsonb;
  v_role text;
  v_new_source text := $pending_guard_body$
declare
  v_journal_id constant bigint := check_journal.id;
  j public.journal;
  r public.pending_invoice_reversal;
  v_item public.pending_invoice_reclassification_items;
  v_run public.pending_invoice_reclassification_runs;
  v_transaction public."transaction";
  v_item_count integer;
  v_reversal_count integer;
  v_annual boolean;
  debits numeric;
  credits numeric;
  debit_original numeric;
  credit_original numeric;
  expected_local numeric;
  expected_original numeric;
begin
  select journal_row.* into j from public.journal journal_row
  where journal_row.journal_id=v_journal_id
    and journal_row.subsidiary_id=asset_posting_private.identity();
  if not found or j.transaction_id is null or j.status<>'CONTABILIZADO'
    or not asset_posting_private.finite(j.total_debit)
    or j.total_debit<=0
    or abs(j.total_debit-j.total_credit)>.005 then
    raise exception using errcode='55000',message='No se confirmó un asiento equilibrado.';
  end if;

  select count(*) into v_reversal_count from public.pending_invoice_reversal reversal_row
  where reversal_row.reversal_journal_id=v_journal_id;
  select count(*) into v_item_count from public.pending_invoice_reclassification_items item
  where item.reclassification_journal_id=v_journal_id;
  if v_reversal_count>1 or v_item_count>1
    or (v_reversal_count>0 and v_item_count>0) then
    raise exception using errcode='55000',message='El asiento tiene trazabilidad de pendiente ambigua.';
  end if;
  select reversal_row.* into r from public.pending_invoice_reversal reversal_row
  where reversal_row.reversal_journal_id=v_journal_id;
  -- A later reversal may retain its source's annual label. Its reversal snapshot
  -- remains authoritative unless an annual item also claims this same journal.
  v_annual:=v_item_count>0 or (v_reversal_count=0
    and j.journal_type='Reclasificación Anual de Pendientes de Facturar');
  if v_reversal_count>0 then
    if not asset_posting_private.finite(r.reversed_local)
      or not asset_posting_private.finite(r.reversed_foreign)
      or r.reversed_local<=0 or r.reversed_foreign<=0
      or abs(j.total_debit-r.reversed_foreign)>.000001 then
      raise exception using errcode='55000',message='El asiento no concilia en moneda original.';
    end if;
    expected_local:=r.reversed_local;
    expected_original:=r.reversed_foreign;
  elsif v_annual then
    if v_item_count<>1 then
      raise exception using errcode='55000',message='La reclasificación anual no tiene su snapshot protegido.';
    end if;
    select item.* into v_item from public.pending_invoice_reclassification_items item
    where item.reclassification_journal_id=v_journal_id;
    select annual_run.* into v_run from public.pending_invoice_reclassification_runs annual_run
    where annual_run.id=v_item.run_id;
    if not found or v_run.status is distinct from 'POSTED'
      or v_run.subsidiary_id is distinct from j.subsidiary_id
      or v_item.subsidiary_id is distinct from j.subsidiary_id
      or v_item.currency_id is distinct from j.currency_id
      or j.journal_date is distinct from v_run.reclassification_date
      or asset_posting_private.finite(v_item.local_amount) is not true
      or asset_posting_private.finite(v_item.foreign_amount) is not true
      or v_item.local_amount<=0 or v_item.foreign_amount<=0
      or asset_posting_private.finite(v_item.historical_exchange_rate) is not true
      or v_item.historical_exchange_rate<=0
      or j.exchange_rate is distinct from v_item.historical_exchange_rate then
      raise exception using errcode='55000',message='El snapshot anual no corresponde al asiento.';
    end if;
    -- Both snapshots are accounting facts rounded at source precision. In
    -- particular, do not rederive the frozen local residual from original*rate.
    expected_local:=round(v_item.local_amount*2,6);
    expected_original:=round(v_item.foreign_amount*2,6);
    if asset_posting_private.finite(expected_local) is not true
      or asset_posting_private.finite(expected_original) is not true
      or asset_posting_private.finite(j.total_credit) is not true
      or j.total_credit<=0
      or abs(j.total_debit-expected_original)>.000001
      or abs(j.total_credit-expected_original)>.000001 then
      raise exception using errcode='55000',message='La cabecera anual no concilia en moneda original.';
    end if;
    select transaction_row.* into v_transaction from public."transaction" transaction_row
    where transaction_row.transaction_id=j.transaction_id;
    if not found
      or v_transaction.subsidiary_id is distinct from j.subsidiary_id
      or v_transaction.currency_id is distinct from v_item.currency_id
      or v_transaction.exchange_rate is distinct from v_item.historical_exchange_rate
      or v_transaction.tran_date is distinct from j.journal_date
      or v_transaction.fiscal_period_id is distinct from j.fiscal_period_id
      or asset_posting_private.finite(v_transaction.total_amount) is not true
      or abs(v_transaction.total_amount-expected_original)>.000001 then
      raise exception using errcode='55000',message='La transacción anual no corresponde al snapshot.';
    end if;
    if exists(select 1 from public.gl_impact impact
      where impact.transaction_id=j.transaction_id
        and (impact.subsidiary_id is distinct from j.subsidiary_id
          or impact.original_currency_id is distinct from v_item.currency_id)) then
      raise exception using errcode='55000',message='El mayor anual tiene filial o moneda original incoherentes.';
    end if;
  else
    expected_local:=j.total_debit;
  end if;

  select sum(impact.debit_amount),sum(impact.credit_amount),
    sum(impact.debit_fx),sum(impact.credit_fx)
  into debits,credits,debit_original,credit_original
  from public.gl_impact impact where impact.transaction_id=j.transaction_id;
  if asset_posting_private.finite(debits) is not true
    or asset_posting_private.finite(credits) is not true
    or abs(debits-credits)>.005
    or abs(debits-expected_local)>.005
    or (v_annual and abs(credits-expected_local)>.005) then
    raise exception using errcode='55000',message='El mayor no corresponde al asiento en moneda local.';
  end if;
  if (v_reversal_count>0 or v_annual) and (
    asset_posting_private.finite(debit_original) is not true
    or asset_posting_private.finite(credit_original) is not true
    or abs(debit_original-expected_original)>.000001
    or abs(credit_original-expected_original)>.000001) then
    raise exception using errcode='55000',message='El mayor no concilia en moneda original.';
  end if;
end
$pending_guard_body$;
begin
  if v_oid is null then
    raise exception using errcode='55000',message='Falta el validador privado de pendientes.';
  end if;
  select proc.prosrc,to_jsonb(proc)-'prosrc'
    into v_old_source,v_before
  from pg_catalog.pg_proc proc where proc.oid=v_oid;
  v_current_hash:=md5(replace(v_old_source,chr(13)||chr(10),chr(10)));
  if v_current_hash not in (v_old_hash,v_new_hash)
    or md5(v_new_source)<>v_new_hash then
    raise exception using errcode='55000',message='La fuente del validador de pendientes no es la esperada.';
  end if;
  if (v_before->>'prosecdef')::boolean is not true
    or (v_before->>'proretset')::boolean is not false
    or (v_before->>'prorettype')::oid<>'pg_catalog.void'::regtype::oid
    or v_before->'proconfig' is distinct from
      '["search_path=pg_catalog, public, pg_temp"]'::jsonb then
    raise exception using errcode='55000',message='Los atributos del validador privado no son los esperados.';
  end if;
  foreach v_role in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(v_role,v_oid,'EXECUTE') then
      raise exception using errcode='55000',message='El validador privado tiene ejecución expuesta.';
    end if;
  end loop;

  if v_current_hash=v_old_hash then
    -- Reuse the server's complete CREATE OR REPLACE definition. Change only its
    -- unique body occurrence; preserve language, owner, ACL and all attributes.
    v_definition:=pg_get_functiondef(v_oid);
    if left(v_definition,27)<>'CREATE OR REPLACE FUNCTION '
      or length(v_definition)-length(replace(v_definition,v_old_source,''))
        <>length(v_old_source) then
      raise exception using errcode='55000',message='No se pudo delimitar la definición del validador.';
    end if;
    execute replace(v_definition,v_old_source,v_new_source);
  end if;

  select to_jsonb(proc)-'prosrc',
    md5(replace(proc.prosrc,chr(13)||chr(10),chr(10)))
  into v_after,v_current_hash from pg_catalog.pg_proc proc where proc.oid=v_oid;
  if not found or v_current_hash<>v_new_hash
    or to_regprocedure('pending_invoice_private.check_journal(bigint)')::oid is distinct from v_oid
    or v_after is distinct from v_before then
    raise exception using errcode='55000',message='La actualización alteró atributos o identidad del validador.';
  end if;
  foreach v_role in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(v_role,v_oid,'EXECUTE') then
      raise exception using errcode='55000',message='El validador privado quedó expuesto.';
    end if;
  end loop;
end
$pending_guard_migration$;
