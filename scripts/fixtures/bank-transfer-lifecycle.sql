alter table public.bank_transaction rename column bank_transaction_id to bank_tran_id;
update public.role_access_matrix set can_delete=true where role_id=1 and resource_key='banking:bank-transfers';
alter table public.journal add column reversed_from_journal_id bigint;
alter table public.fiscal_periods add column gl_closed boolean default false,add column is_inactive boolean default false;
create table public.bank_reconciliation(bank_account_id bigint,reconciliation_date date,status text);
create table public.bank_reconciliation_match(bank_tran_id bigint);
create table public.quadratic_bank_reconciliations(bank_account_id bigint,period_year int,period_month int,status text);
create table public.quadratic_reconciliation_items(bank_tran_id bigint);
create table public.quadratic_reconciliation_matches(bank_tran_id bigint);
alter table public.gl_impact add column transaction_id bigint,add column fiscal_period_id bigint,add column accounting_book_id bigint default 1,
 add column debit_fx numeric,add column credit_fx numeric,add column original_currency_id bigint;
create function public.sync_journal_gl_impacts(target_journal_id bigint) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare j public.journal;
begin
 select * into j from public.journal where journal_id=target_journal_id;
 delete from public.gl_impact where transaction_id=j.transaction_id;
 insert into public.gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date)
 select j.transaction_id,l.account_id,j.subsidiary_id,j.fiscal_period_id,1,l.debit,l.credit,l.debit_fx,l.credit_fx,j.journal_date from public.journal_line l where l.journal_id=j.journal_id;
end$$;
create function public.synthetic_transfer_gl_sync() returns trigger language plpgsql as $$
begin
 if current_setting('nexo.defer_journal_gl_sync',true) is distinct from 'on' then perform public.sync_journal_gl_impacts(coalesce(new.journal_id,old.journal_id));end if;
 return coalesce(new,old);
end$$;
create trigger synthetic_transfer_gl after insert or delete or update on public.journal_line for each row execute function public.synthetic_transfer_gl_sync();
