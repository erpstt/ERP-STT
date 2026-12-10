-- Reuse the existing reversal authorization and accounting implementation.
create function public.void_journal_from_catalog(p_journal_id bigint,p_reason text,p_date date)
returns bigint language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;source public.journal;period public.fiscal_periods;reversal bigint;reversal_transaction bigint;reason text:=trim(p_reason);
begin
 sid:=journal_entry_private.assert_access('edit');
 if reason is null or length(reason) not between 10 and 1000 then raise exception 'Escriba un motivo de entre 10 y 1000 caracteres.';end if;
 select * into source from public.journal where journal_id=p_journal_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='El diario no está disponible en la subsidiaria activa.';end if;
 if source.status is distinct from 'CONTABILIZADO' then raise exception 'El diario ya está anulado o no está contabilizado.';end if;
 if source.reversed_from_journal_id is not null or coalesce(source.is_opening_balance,false) or coalesce(source.is_year_end_closing,false) or source.fx_revaluation_run_id is not null or coalesce(source.asset_proposal_internal,false) then raise exception 'Este asiento debe gestionarse desde su proceso de origen.';end if;
 select * into period from public.fiscal_periods where fiscal_period_id=source.fiscal_period_id and subsidiary_id=sid for share;
 if not found or coalesce(period.is_closed,false) or coalesce(period.gl_closed,false) or coalesce(period.is_inactive,false) then raise exception 'El período del diario está cerrado o inactivo.';end if;
 if p_date is null or p_date<period.start_date or p_date>period.end_date then raise exception 'La fecha de anulación debe pertenecer al período original habilitado.';end if;
 -- This function verifies the active role's accounting:journal:reverse permission,
 -- the supported manual journal types and the original accounting period.
 reversal:=public.reverse_journal_entry(p_journal_id);
 select transaction_id into strict reversal_transaction from public.journal where journal_id=reversal;
 update public.journal set journal_date=p_date,memo=coalesce(memo,'')||E'\nMotivo de anulación: '||reason where journal_id=reversal;
 update public."transaction" set tran_date=p_date where transaction_id=reversal_transaction;
 update public.gl_impact set posting_date=p_date where transaction_id=reversal_transaction;
 update public.journal set memo=coalesce(memo,'')||E'\nAnulado mediante reversión #'||reversal::text||'. Motivo: '||reason where journal_id=p_journal_id;
 return reversal;
end $$;
revoke all on function public.void_journal_from_catalog(bigint,text,date) from public,anon,service_role;
grant execute on function public.void_journal_from_catalog(bigint,text,date) to authenticated;
notify pgrst,'reload schema';
