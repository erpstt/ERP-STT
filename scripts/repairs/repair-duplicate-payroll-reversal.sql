-- Explicitly authorized repair of the identified business document only.
-- Every precondition, backup, removal and postcondition is one transaction.
do $$
declare j public.journal;s public.journal;duplicate_period bigint;bad boolean;backup jsonb;after_snapshot jsonb;removed bigint[];
 v_repair_key text:='ECU-TTE:REV-ASI_NOM-00000020:duplicate-gl-v1';
begin
 if exists(select 1 from journal_entry_private.reversal_gl_repairs r where r.repair_key=v_repair_key)then raise notice 'Repair already recorded; no changes';return;end if;
 select target.* into strict j from public.journal target join public.subsidiaries company on company.subsidiary_id=target.subsidiary_id
 where target.journal_number='REV-ASI_NOM-00000020-ECU-TTE'and company.name='TOTAL TALENT ECUADOR TOTAECUA S.A.'for update of target;
 select * into strict s from public.journal where journal_id=j.reversed_from_journal_id for update;
 if s.journal_number<>'ASI_NOM-00000020-ECU-TTE'or s.status<>'ANULADO'or j.status<>'CONTABILIZADO'or j.journal_type<>'Reversión'
 or j.subsidiary_id<>s.subsidiary_id or j.fiscal_period_id<>s.fiscal_period_id or j.currency_id<>s.currency_id or j.exchange_rate<>s.exchange_rate
 or j.journal_date<>date '2026-11-30'or j.total_debit<>4584.18 or j.total_credit<>4584.18 then raise exception 'Journal identity or totals changed. Repair cancelled.';end if;
 perform 1 from public.gl_impact where transaction_id in(j.transaction_id,s.transaction_id)for update;
 if(select count(distinct fiscal_period_id)from public.gl_impact where transaction_id=j.transaction_id and fiscal_period_id<>j.fiscal_period_id)<>1 then raise exception 'Unexpected duplicate period';end if;
 select min(fiscal_period_id)into duplicate_period from public.gl_impact where transaction_id=j.transaction_id and fiscal_period_id<>j.fiscal_period_id;
 if not exists(select 1 from public.fiscal_periods f where f.fiscal_period_id=duplicate_period and f.subsidiary_id=j.subsidiary_id and j.created_at::date between f.start_date and f.end_date)
 or exists(select 1 from public.gl_impact where transaction_id=s.transaction_id and fiscal_period_id is distinct from s.fiscal_period_id)then raise exception 'Period provenance changed';end if;
 if exists(select 1 from public.activos_fijos_propuestas p join public.gl_impact g using(gl_impact_id)where g.transaction_id=j.transaction_id)
 or exists(select 1 from public.asset_depreciation p join public.gl_impact g using(gl_impact_id)where g.transaction_id=j.transaction_id)then raise exception 'Referenced GL rows require separate review';end if;
 -- Compare multiplicities, not DISTINCT. Legitimate equal source lines survive.
 with expected as(select jsonb_build_array(account_id,subsidiary_id,j.fiscal_period_id,accounting_book_id,credit_amount,debit_amount,credit_fx,debit_fx,j.journal_date,original_currency_id,opening_balance_line_id)k,count(*)n from public.gl_impact where transaction_id=s.transaction_id group by 1),
 actual as(select jsonb_build_array(account_id,subsidiary_id,j.fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id,opening_balance_line_id)k,count(*)n,count(*)filter(where fiscal_period_id=j.fiscal_period_id)correct_n,count(*)filter(where fiscal_period_id=duplicate_period)duplicate_n from public.gl_impact where transaction_id=j.transaction_id group by 1)
 select exists(select 1 from expected e full join actual a using(k)where e.n is null or a.n is null or a.n<>e.n*2 or a.correct_n<>e.n or a.duplicate_n<>e.n)into bad;
 if bad or(select count(*)from public.gl_impact where transaction_id=s.transaction_id)<>10 or(select count(*)from public.gl_impact where transaction_id=j.transaction_id)<>20 then raise exception 'GL no longer consists of exactly two complete reversal sets';end if;
 if(select sum(debit_amount)from public.gl_impact where transaction_id=s.transaction_id)<>s.total_debit or(select sum(credit_amount)from public.gl_impact where transaction_id=s.transaction_id)<>s.total_credit then raise exception 'Source GL does not match its journal';end if;
 select jsonb_agg(to_jsonb(g)order by gl_impact_id)into backup from public.gl_impact g where transaction_id=j.transaction_id;
 insert into journal_entry_private.reversal_gl_repairs(repair_key,reason,journal_id,source_journal_id,before_rows)
 values(v_repair_key,'Corrección solicitada por el usuario: doble impacto automático y manual al anular el diario. Se preservan el diario, sus líneas y el conjunto del período original de noviembre. Se retira únicamente el conjunto duplicado del período de creación de diciembre.',j.journal_id,s.journal_id,backup);
 with deleted as(delete from public.gl_impact g where g.transaction_id=j.transaction_id and g.fiscal_period_id=duplicate_period returning g.gl_impact_id)
 select array_agg(gl_impact_id order by gl_impact_id)into removed from deleted;
 if cardinality(removed)is distinct from 10 then raise exception 'Unexpected removal count';end if;
 with expected as(select jsonb_build_array(account_id,subsidiary_id,j.fiscal_period_id,accounting_book_id,credit_amount,debit_amount,credit_fx,debit_fx,j.journal_date,original_currency_id,opening_balance_line_id)k,count(*)n from public.gl_impact where transaction_id=s.transaction_id group by 1),
 actual as(select jsonb_build_array(account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id,opening_balance_line_id)k,count(*)n from public.gl_impact where transaction_id=j.transaction_id group by 1)
 select exists(select 1 from expected e full join actual a using(k)where e.n is distinct from a.n)into bad;
 if bad or(select sum(debit_amount)from public.gl_impact where transaction_id=j.transaction_id)<>j.total_debit or(select sum(credit_amount)from public.gl_impact where transaction_id=j.transaction_id)<>j.total_credit then raise exception 'Repaired GL does not match the saved reversal';end if;
 select jsonb_agg(to_jsonb(g)order by gl_impact_id)into after_snapshot from public.gl_impact g where transaction_id=j.transaction_id;
 update journal_entry_private.reversal_gl_repairs r set after_rows=after_snapshot,removed_ids=removed where r.repair_key=v_repair_key;
end $$;
