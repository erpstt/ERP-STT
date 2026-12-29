-- Transfers retain their identity when edited and their original posting when voided.
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table public.bank_transfer add column commission_account_id bigint references public.chart_accounts(account_id),
 add column void_reason text,add column voided_at timestamptz,add column voided_by bigint references public.users(user_id),
 add column reversal_journal_id bigint references public.journal(journal_id);

create function bank_transfer_private.mutation_reason(h public.bank_transfer)
returns text language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=public.active_subsidiary_id();
begin
 if h.status is distinct from 'APROBADA' or h.reversal_journal_id is not null then return 'La transferencia está anulada.';end if;
 if h.source_amount is null or h.destination_amount is null or h.commission_amount is null or h.source_amount<=0 or h.destination_amount<=0 or h.commission_amount<0
  or h.source_amount::text in('NaN','Infinity','-Infinity') or h.destination_amount::text in('NaN','Infinity','-Infinity') or h.commission_amount::text in('NaN','Infinity','-Infinity')
  or exists(select 1 from public.bank_account b where b.bank_account_id in(h.from_account_id,h.to_account_id) and(b.balance is null or b.balance::text in('NaN','Infinity','-Infinity')))
 then return 'Los importes o saldos de la transferencia requieren revisión.';end if;
 if not exists(select 1 from public.journal j join public."transaction" t on t.transaction_id=j.transaction_id
  join public.bank_account src on src.bank_account_id=h.from_account_id join public.bank_account dst on dst.bank_account_id=h.to_account_id
  join public.transaction_types tt on tt.transaction_type_id=t.transaction_type_id
  where j.journal_id=h.journal_id and j.transaction_id=h.transaction_id and h.subsidiary_id=sid and j.subsidiary_id=sid
   and t.subsidiary_id=sid and src.subsidiary_id=sid and dst.subsidiary_id=sid and src.bank_account_id<>dst.bank_account_id
   and j.status='CONTABILIZADO' and j.journal_type='Transferencia bancaria' and tt.abbreviation='TRF_BAN'
   and j.journal_number=h.transfer_number and t.tran_number=h.transfer_number and j.journal_date=h.transfer_date and t.tran_date=h.transfer_date
   and j.fiscal_period_id=t.fiscal_period_id and t.total_amount=h.source_base_amount)
  or exists(select 1 from public.bank_transfer other where other.transfer_id<>h.transfer_id and(other.journal_id=h.journal_id or other.transaction_id=h.transaction_id))
  or exists(select 1 from public.journal j where j.reversed_from_journal_id=h.journal_id)
 then return 'El origen contable de la transferencia requiere revisión.';end if;
 if not exists(select 1 from public.gl_impact g where g.transaction_id=h.transaction_id)
  or exists(select 1 from public.gl_impact g join public.journal j on j.journal_id=h.journal_id where g.transaction_id=h.transaction_id
   and(g.subsidiary_id is distinct from sid or g.fiscal_period_id is distinct from j.fiscal_period_id or g.posting_date is distinct from h.transfer_date))
  or exists(select 1 from public.gl_impact g where g.transaction_id=h.transaction_id group by g.accounting_book_id
   having abs(sum(g.debit_amount-g.credit_amount))>.005)
 then return 'El impacto contable de la transferencia requiere revisión.';end if;
 if not exists(select 1 from public.fiscal_periods f join public.journal j on j.fiscal_period_id=f.fiscal_period_id
  where j.journal_id=h.journal_id and f.subsidiary_id=sid and h.transfer_date between f.start_date and f.end_date
  and not coalesce(f.is_closed,false) and not coalesce((to_jsonb(f)->>'gl_closed')::boolean,false)
  and not coalesce((to_jsonb(f)->>'is_inactive')::boolean,false)) then return 'El período original está cerrado o inactivo.';end if;
 if (select count(*) from public.bank_transaction b where b.transaction_id=h.transaction_id)<>2
  or not exists(select 1 from public.bank_transaction b where b.transaction_id=h.transaction_id and b.bank_account_id=h.from_account_id and b.amount=-(h.source_amount+h.commission_amount))
  or not exists(select 1 from public.bank_transaction b where b.transaction_id=h.transaction_id and b.bank_account_id=h.to_account_id and b.amount=h.destination_amount)
  or exists(select 1 from public.bank_transaction b where b.transaction_id=h.transaction_id and(b.tran_type is distinct from 'TRF_BAN'
   or b.tran_date is distinct from h.transfer_date or b.value_date is distinct from h.accreditation_date
   or b.reconciliation_status is distinct from 'PENDIENTE_EN_TRANSITO'
   or exists(select 1 from public.bank_reconciliation_match m where m.bank_tran_id=b.bank_tran_id)
   or exists(select 1 from public.quadratic_reconciliation_items m where m.bank_tran_id=b.bank_tran_id)
   or exists(select 1 from public.quadratic_reconciliation_matches m where m.bank_tran_id=b.bank_tran_id)))
 then return 'La transferencia está conciliada, punteada o sus movimientos requieren revisión.';end if;
 if exists(select 1 from public.bank_reconciliation r where r.bank_account_id in(h.from_account_id,h.to_account_id) and r.status='CERRADA' and r.reconciliation_date>=h.transfer_date)
  or exists(select 1 from public.quadratic_bank_reconciliations q where q.bank_account_id in(h.from_account_id,h.to_account_id) and q.status in('approved','closed')
   and(make_date(q.period_year,q.period_month,1)+interval'1 month'-interval'1 day')::date>=h.transfer_date)
 then return 'La transferencia pertenece a una conciliación aprobada o cerrada.';end if;
 return null;
end$$;

create function bank_transfer_private.read_source(p_transfer_id bigint)
returns public.bank_transfer language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare h public.bank_transfer;sid bigint:=bank_transfer_private.assert_access('view');
begin
 select b.* into h from public.bank_transfer b join public.bank_account src on src.bank_account_id=b.from_account_id and src.subsidiary_id=sid
 join public.bank_account dst on dst.bank_account_id=b.to_account_id and dst.subsidiary_id=sid
 join public.journal j on j.journal_id=b.journal_id and j.subsidiary_id=sid and j.transaction_id=b.transaction_id
 join public."transaction" t on t.transaction_id=b.transaction_id and t.subsidiary_id=sid
 where b.transfer_id=p_transfer_id and b.subsidiary_id=sid;
 if not found then raise exception using errcode='42501',message='La transferencia no está disponible en la subsidiaria activa.';end if;
 return h;
end$$;

create function public.bank_transfer_detail(p_transfer_id bigint)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare h public.bank_transfer;reason text;can_edit boolean:=false;can_void boolean:=false;fee_account bigint;
begin
 h:=bank_transfer_private.read_source(p_transfer_id);reason:=bank_transfer_private.mutation_reason(h);
 begin perform bank_transfer_private.assert_access('edit');can_edit:=reason is null and(select count(distinct g.accounting_book_id) from public.gl_impact g where g.transaction_id=h.transaction_id)<=1;exception when insufficient_privilege then null;end;
 begin perform bank_transfer_private.assert_access('delete');can_void:=reason is null;exception when insufficient_privilege then null;end;
 fee_account:=coalesce(h.commission_account_id,(select l.account_id from public.journal_line l where l.journal_id=h.journal_id and l.note='Comisión bancaria '||h.transfer_number order by l.journal_line_id limit 1));
 return jsonb_build_object('header',to_jsonb(h)||jsonb_build_object('commission_account_id',fee_account),'revision',md5(to_jsonb(h)::text),
  '_actions',jsonb_build_object('canEdit',can_edit,'canVoid',can_void,'reason',reason),'journal',public.bank_transfer_journal(p_transfer_id));
end$$;

create function bank_transfer_private.lock_source(p_id bigint,p_revision text,p_action text,p_accounts bigint[] default '{}')
returns public.bank_transfer language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare h public.bank_transfer;sid bigint;reason text;
begin
 sid:=bank_transfer_private.assert_access('view');perform bank_transfer_private.assert_access(p_action);
 select * into h from public.bank_transfer where transfer_id=p_id and subsidiary_id=sid for update;
 if not found then raise exception using errcode='42501',message='La transferencia no está disponible.';end if;
 if p_revision is null or p_revision is distinct from md5(to_jsonb(h)::text) then raise exception using errcode='55000',message='La transferencia cambió. Cierre la ventana y vuelva a abrirla.';end if;
 perform 1 from public.bank_account b where b.bank_account_id=any(p_accounts||array[h.from_account_id,h.to_account_id]) and b.subsidiary_id=sid order by b.bank_account_id for update;
 perform 1 from public.journal where journal_id=h.journal_id for update;
 perform 1 from public.fiscal_periods f join public.journal j on j.fiscal_period_id=f.fiscal_period_id where j.journal_id=h.journal_id for share of f;
 perform 1 from public."transaction" where transaction_id=h.transaction_id for update;
 perform 1 from public.bank_transaction where transaction_id=h.transaction_id for update;
 perform 1 from public.gl_impact where transaction_id=h.transaction_id for update;
 reason:=bank_transfer_private.mutation_reason(h);
 if reason is not null then raise exception using errcode='55000',message=reason;end if;
 return h;
end$$;

create or replace function bank_transfer_private.save_existing(p_payload jsonb,p_transfer_id bigint) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=active_subsidiary_id();uid bigint:=app_user_id();src bank_account%rowtype;dst bank_account%rowtype;d date:=(p_payload->>'transferDate')::date;ad date:=coalesce(nullif(p_payload->>'accreditationDate','')::date,d);sa numeric:=(p_payload->>'sourceAmount')::numeric;da numeric:=(p_payload->>'destinationAmount')::numeric;fee numeric:=coalesce(nullif(p_payload->>'commissionAmount','')::numeric,0);sr numeric;dr numeric;applied numeric;sb numeric;db numeric;fx numeric;tt bigint;status_key bigint;fp bigint;base_currency bigint;num text;tid bigint;jid bigint;trid bigint;fx_account bigint;fee_account bigint;original public.bank_transfer;
begin
 select * into strict original from public.bank_transfer where transfer_id=p_transfer_id;
 if sid is null then raise exception 'Seleccione una subsidiaria antes de transferir.';end if;if d is null or ad is null then raise exception 'Las fechas de emisión y acreditación son obligatorias.';end if;if ad<d then raise exception 'La fecha de acreditación no puede ser anterior a la emisión.';end if;if sa<=0 or da<=0 or fee<0 then raise exception 'Los montos deben ser positivos.';end if;
 select * into src from bank_account where bank_account_id=(p_payload->>'sourceAccountId')::bigint for update;select * into dst from bank_account where bank_account_id=(p_payload->>'destinationAccountId')::bigint for update;
 if src.bank_account_id is null or dst.bank_account_id is null then raise exception 'Seleccione cuentas bancarias válidas.';end if;if src.bank_account_id=dst.bank_account_id then raise exception 'Las cuentas deben ser diferentes.';end if;if src.subsidiary_id<>sid or dst.subsidiary_id<>sid then raise exception 'Ambas cuentas deben pertenecer a la subsidiaria activa.';end if;if src.balance<sa+fee then raise exception 'Saldo insuficiente: disponible %, requerido %.',round(src.balance,2),round(sa+fee,2);end if;if src.currency_id=dst.currency_id and abs(sa-da)>.005 then raise exception 'En la misma moneda ambos montos deben ser iguales.';end if;
 select currency_id into base_currency from subsidiaries where subsidiary_id=sid;sr:=case when src.currency_id=base_currency then 1 else coalesce((select spot_rate from exchange_rates where from_currency_id=src.currency_id and to_currency_id=base_currency and effective_date<=d order by effective_date desc limit 1),(select 1/spot_rate from exchange_rates where from_currency_id=base_currency and to_currency_id=src.currency_id and effective_date<=d order by effective_date desc limit 1)) end;dr:=case when dst.currency_id=base_currency then 1 else coalesce((select spot_rate from exchange_rates where from_currency_id=dst.currency_id and to_currency_id=base_currency and effective_date<=d order by effective_date desc limit 1),(select 1/spot_rate from exchange_rates where from_currency_id=base_currency and to_currency_id=dst.currency_id and effective_date<=d order by effective_date desc limit 1)) end;
 if d=original.transfer_date and src.bank_account_id=original.from_account_id then sr:=original.source_base_rate;end if;
 if d=original.transfer_date and dst.bank_account_id=original.to_account_id then dr:=original.destination_base_rate;end if;
 if sr is null or dr is null then raise exception 'No existe tipo de cambio a moneda base para la fecha.';end if;applied:=case when src.currency_id=base_currency and dst.currency_id=base_currency then 1 when src.currency_id=dst.currency_id then sr when src.currency_id=base_currency then sa/da when dst.currency_id=base_currency then da/sa else sr end;sb:=round(sa*sr,6);db:=round(da*dr,6);fx:=round(db-sb,6);select transaction_type_id into tt from transaction_types where abbreviation='TRF_BAN' limit 1;select status_id into status_key from status where code='APROBADO' and module='Transacciones' limit 1;select f.fiscal_period_id into fp from public.fiscal_periods f where f.subsidiary_id=sid and d between f.start_date and f.end_date and not coalesce(f.is_closed,false) and not coalesce((to_jsonb(f)->>'gl_closed')::boolean,false) and not coalesce((to_jsonb(f)->>'is_inactive')::boolean,false) order by case when f.fiscal_period_id=(select j.fiscal_period_id from public.journal j where j.journal_id=original.journal_id) then 0 else 1 end,f.fiscal_period_id limit 1;if tt is null or status_key is null then raise exception 'Configure TRF_BAN y el estado APROBADO.';end if;if fp is null then raise exception 'No existe un período contable abierto para la fecha.';end if;
 num:=original.transfer_number;tid:=original.transaction_id;jid:=original.journal_id;
 update public."transaction" set tran_date=d,currency_id=src.currency_id,exchange_rate=sr,fiscal_period_id=fp,total_amount=sb where transaction_id=tid;
 update public.journal set journal_date=d,currency_id=base_currency,fiscal_period_id=fp,exchange_rate=1,memo=coalesce(nullif(p_payload->>'concept',''),'Transferencia entre cuentas'),total_debit=db+greatest(-fx,0)+fee*sr,total_credit=sb+greatest(fx,0)+fee*sr where journal_id=jid;
 insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note) values(jid,dst.account_id,da,0,db,0,'Entrada '||num),(jid,src.account_id,0,sa+fee,0,sb+fee*sr,'Salida '||num);
 if fee>0 then fee_account:=nullif(p_payload->>'commissionAccountId','')::bigint;if fee_account is null then raise exception 'Seleccione la cuenta contable de comisión.';end if;insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note) values(jid,fee_account,fee,0,fee*sr,0,'Comisión bancaria '||num);end if;
 if abs(fx)>.005 then select ca.account_id into fx_account from chart_accounts ca join account_subsidiaries aus using(account_id) where aus.subsidiary_id=sid and aus.is_active and not ca.is_inactive and not ca.is_summary and (lower(ca.account_name) like '%cambi%' or lower(ca.account_name) like '%exchange%') order by case when fx>0 and lower(ca.account_name) like '%ganan%' then 0 when fx<0 and lower(ca.account_name) like '%pérd%' then 0 else 1 end limit 1;if fx_account is null then raise exception 'Configure una cuenta de ganancia/pérdida cambiaria.';end if;insert into journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note) values(jid,fx_account,case when fx<0 then abs(fx) else 0 end,case when fx>0 then fx else 0 end,case when fx<0 then abs(fx) else 0 end,case when fx>0 then fx else 0 end,'Diferencial cambiario '||num);end if;
 trid:=original.transfer_id;
 update public.bank_transfer set from_account_id=src.bank_account_id,to_account_id=dst.bank_account_id,amount=sa,transfer_date=d,accreditation_date=ad,
 bank_confirmation=nullif(p_payload->>'bankConfirmation',''),concept=nullif(p_payload->>'concept',''),source_amount=sa,destination_amount=da,applied_exchange_rate=applied,
 source_base_rate=sr,destination_base_rate=dr,source_base_amount=sb,destination_base_amount=db,fx_gain_loss=fx,commission_amount=fee where transfer_id=trid;
 insert into bank_transaction(tran_date,value_date,bank_account_id,transaction_id,amount,tran_type,reference_number,description,reconciliation_status) values(d,ad,src.bank_account_id,tid,-(sa+fee),'TRF_BAN',coalesce(nullif(p_payload->>'bankConfirmation',''),num),coalesce(nullif(p_payload->>'concept',''),'Transferencia saliente'),'PENDIENTE_EN_TRANSITO'),(d,ad,dst.bank_account_id,tid,da,'TRF_BAN',coalesce(nullif(p_payload->>'bankConfirmation',''),num),coalesce(nullif(p_payload->>'concept',''),'Transferencia entrante'),'PENDIENTE_EN_TRANSITO');update bank_account set balance=balance-sa-fee where bank_account_id=src.bank_account_id;update bank_account set balance=balance+da where bank_account_id=dst.bank_account_id;return jsonb_build_object('transferId',trid,'transactionNumber',num,'journalId',jid);
end$$;

create function public.update_bank_transfer(p_transfer_id bigint,p_payload jsonb,p_revision text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare h public.bank_transfer;sid bigint;src bigint;dst bigint;sa numeric;da numeric;fee numeric;fee_account bigint;d date;ad date;result jsonb;
begin
 perform bank_transfer_private.assert_access('view');sid:=bank_transfer_private.assert_access('edit');
 if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception using errcode='22023',message='Indique los datos de la transferencia.';end if;
 src:=(p_payload->>'sourceAccountId')::bigint;dst:=(p_payload->>'destinationAccountId')::bigint;
 sa:=(p_payload->>'sourceAmount')::numeric;da:=(p_payload->>'destinationAmount')::numeric;fee:=coalesce(nullif(p_payload->>'commissionAmount','')::numeric,0);
 d:=(p_payload->>'transferDate')::date;ad:=coalesce(nullif(p_payload->>'accreditationDate','')::date,d);
 if src is null or dst is null or src=dst or sa is null or da is null or sa<=0 or da<=0 or fee<0
  or sa::text in('NaN','Infinity','-Infinity') or da::text in('NaN','Infinity','-Infinity') or fee::text in('NaN','Infinity','-Infinity')
  or sa<>round(sa,6) or da<>round(da,6) or fee<>round(fee,6) or d is null or not isfinite(d) or ad is null or not isfinite(ad) or ad<d
 then raise exception using errcode='22023',message='Revise cuentas, fechas e importes de la transferencia.';end if;
 h:=bank_transfer_private.lock_source(p_transfer_id,p_revision,'edit',array[src,dst]);
 if (select count(distinct g.accounting_book_id) from public.gl_impact g where g.transaction_id=h.transaction_id)>1 then raise exception using errcode='55000',message='La transferencia afecta varios libros y requiere un ajuste contable.';end if;
 perform 1 from public.fiscal_periods f where f.subsidiary_id=sid and d between f.start_date and f.end_date for share;
 if (select count(*) from public.bank_account b where b.bank_account_id in(src,dst) and b.subsidiary_id=sid and not coalesce(b.is_credit_card,false))<>2
  or exists(select 1 from public.bank_account b where b.bank_account_id in(src,dst) and not exists(select 1 from public.chart_accounts a join public.account_subsidiaries m using(account_id)
   where a.account_id=b.account_id and m.subsidiary_id=sid and m.is_active and not a.is_inactive and not a.is_summary))
 then raise exception using errcode='42501',message='Las cuentas no están habilitadas en la subsidiaria activa.';end if;
 if not exists(select 1 from public.fiscal_periods f where f.subsidiary_id=sid and d between f.start_date and f.end_date and not coalesce(f.is_closed,false)
  and not coalesce((to_jsonb(f)->>'gl_closed')::boolean,false) and not coalesce((to_jsonb(f)->>'is_inactive')::boolean,false))
 then raise exception using errcode='55000',message='No existe un período contable abierto para la nueva fecha.';end if;
 if exists(select 1 from public.bank_reconciliation r where r.bank_account_id in(src,dst) and r.status='CERRADA' and r.reconciliation_date>=d)
  or exists(select 1 from public.quadratic_bank_reconciliations q where q.bank_account_id in(src,dst) and q.status in('approved','closed')
  and(make_date(q.period_year,q.period_month,1)+interval'1 month'-interval'1 day')::date>=d)
 then raise exception using errcode='55000',message='La nueva fecha pertenece a una conciliación aprobada o cerrada.';end if;
 if fee>0 then
  fee_account:=nullif(p_payload->>'commissionAccountId','')::bigint;
  if not exists(select 1 from public.chart_accounts a join public.account_subsidiaries m using(account_id) where a.account_id=fee_account and m.subsidiary_id=sid and m.is_active
   and not a.is_inactive and not a.is_summary and(lower(a.account_name) like '%comisi%' or lower(a.account_name) like '%gasto banc%'))
  then raise exception using errcode='42501',message='La cuenta de comisión no está habilitada.';end if;
 end if;
 if exists(select 1 from public.bank_account b where b.bank_account_id in(h.from_account_id,h.to_account_id,src,dst)
  and (b.balance is null or b.balance::text in('NaN','Infinity','-Infinity') or b.balance
   +case when b.bank_account_id=h.from_account_id then h.source_amount+h.commission_amount else 0 end
   -case when b.bank_account_id=h.to_account_id then h.destination_amount else 0 end
   -case when b.bank_account_id=src then sa+fee else 0 end +case when b.bank_account_id=dst then da else 0 end<0))
 then raise exception using errcode='55000',message='La edición dejaría una cuenta bancaria sin saldo suficiente.';end if;
 update public.bank_account set balance=balance+h.source_amount+h.commission_amount where bank_account_id=h.from_account_id;
 update public.bank_account set balance=balance-h.destination_amount where bank_account_id=h.to_account_id;
 delete from public.bank_transaction where transaction_id=h.transaction_id;
 delete from public.journal_line where journal_id=h.journal_id;
 result:=bank_transfer_private.save_existing(p_payload,p_transfer_id);
 update public.bank_transfer set commission_account_id=fee_account where transfer_id=p_transfer_id;
 perform public.sync_journal_gl_impacts(h.journal_id);
 return result;
exception when raise_exception then raise exception using errcode='22023',message='Revise las cuentas, fechas, tasas e importes de la transferencia.';
end$$;

create function public.void_bank_transfer(p_transfer_id bigint,p_revision text,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare h public.bank_transfer;j public.journal;t public."transaction";new_jid bigint;new_tid bigint;num text;
 previous_gl_sync text:=current_setting('nexo.defer_journal_gl_sync',true);
begin
 h:=bank_transfer_private.lock_source(p_transfer_id,p_revision,'delete');
 if nullif(btrim(p_reason),'') is null or length(btrim(p_reason))>1000 then raise exception using errcode='22023',message='Indique el motivo de anulación (máximo 1000 caracteres).';end if;
 if (select balance from public.bank_account where bank_account_id=h.to_account_id)<h.destination_amount then
  raise exception using errcode='55000',message='La cuenta destino no tiene saldo suficiente para anular la transferencia.';end if;
 select * into j from public.journal where journal_id=h.journal_id;
 select * into t from public."transaction" where transaction_id=h.transaction_id;
 num:='REV-'||h.transfer_number;
 -- Copy the authoritative GL exactly once, retaining books and original currencies.
 perform set_config('nexo.defer_journal_gl_sync','on',true);
 insert into public."transaction"(tran_number,tran_date,transaction_type_id,subsidiary_id,currency_id,exchange_rate,fiscal_period_id,total_amount,status_id)
 values(num,h.transfer_date,t.transaction_type_id,h.subsidiary_id,t.currency_id,t.exchange_rate,t.fiscal_period_id,t.total_amount,t.status_id) returning transaction_id into new_tid;
 insert into public.journal(journal_number,journal_date,transaction_id,subsidiary_id,currency_id,fiscal_period_id,exchange_rate,memo,journal_type,total_debit,total_credit,status,reversed_from_journal_id)
 values(num,h.transfer_date,new_tid,h.subsidiary_id,j.currency_id,j.fiscal_period_id,j.exchange_rate,'Anulación de '||h.transfer_number||': '||btrim(p_reason),'Reversión',j.total_credit,j.total_debit,'CONTABILIZADO',j.journal_id) returning journal_id into new_jid;
 insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note)
 select new_jid,account_id,credit,debit,credit_fx,debit_fx,'Anulación: '||coalesce(note,'') from public.journal_line where journal_id=h.journal_id;
 insert into public.gl_impact(transaction_id,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,debit_amount,credit_amount,debit_fx,credit_fx,posting_date,original_currency_id)
 select new_tid,account_id,subsidiary_id,fiscal_period_id,accounting_book_id,credit_amount,debit_amount,credit_fx,debit_fx,h.transfer_date,original_currency_id
 from public.gl_impact where transaction_id=h.transaction_id;
 insert into public.bank_transaction(tran_date,value_date,bank_account_id,transaction_id,amount,tran_type,reference_number,description,reconciliation_status)
 select tran_date,value_date,bank_account_id,new_tid,-amount,'TRF_BAN',num,'Anulación: '||btrim(p_reason),'PENDIENTE_EN_TRANSITO' from public.bank_transaction where transaction_id=h.transaction_id;
 update public.bank_account set balance=balance+h.source_amount+h.commission_amount where bank_account_id=h.from_account_id;
 update public.bank_account set balance=balance-h.destination_amount where bank_account_id=h.to_account_id;
 update public.journal set status='ANULADO' where journal_id=h.journal_id;
 update public.bank_transfer set status='ANULADA',void_reason=btrim(p_reason),voided_at=clock_timestamp(),voided_by=public.app_user_id(),reversal_journal_id=new_jid where transfer_id=h.transfer_id;
 perform set_config('nexo.defer_journal_gl_sync',coalesce(previous_gl_sync,''),true);
 return jsonb_build_object('transferId',h.transfer_id,'transactionNumber',h.transfer_number,'reversalJournalId',new_jid,'status','ANULADA');
exception when others then perform set_config('nexo.defer_journal_gl_sync',coalesce(previous_gl_sync,''),true);raise;
end$$;

-- Keep voided transfers visible for review; totals include approved transfers only.
do $$declare body text;changed text;
begin
 body:=pg_get_functiondef('bank_transfer_private.run_bank_transfer_report(jsonb)'::regprocedure);
 changed:=replace(body,'bt.transfer_id,bt.transfer_date','bt.status,bt.transfer_id,bt.transfer_date');
 if changed=body then raise exception 'Unexpected transfer report columns';end if;
 body:=changed;changed:=replace(body,'and bt.status=''APROBADA''','and bt.status in(''APROBADA'',''ANULADA'')');
 if changed=body then raise exception 'Unexpected transfer report status';end if;
 changed:=replace(changed,'sum(source_base_amount)','sum(case when status=''APROBADA'' then source_base_amount else 0 end)');
 changed:=replace(changed,'sum(fx_gain_loss)','sum(case when status=''APROBADA'' then fx_gain_loss else 0 end)');
 execute changed;
end$$;
create or replace function public.run_bank_transfer_report(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;rows jsonb;can_edit boolean:=false;can_void boolean:=false;
begin
 perform bank_transfer_private.assert_access('view');
 begin perform bank_transfer_private.assert_access('edit');can_edit:=true;exception when insufficient_privilege then null;end;
 begin perform bank_transfer_private.assert_access('delete');can_void:=true;exception when insufficient_privilege then null;end;
 result:=bank_transfer_private.run_bank_transfer_report(p_filters);
 select coalesce(jsonb_agg(a||jsonb_build_object('_actions',jsonb_build_object('canEdit',can_edit and reason is null and(select count(distinct g.accounting_book_id) from public.gl_impact g where g.transaction_id=h.transaction_id)<=1,'canVoid',can_void and reason is null,'reason',reason)) order by ord),'[]'::jsonb) into rows
 from jsonb_array_elements(result->'rows') with ordinality source(a,ord)
 join public.bank_transfer h on h.transfer_id=(a->>'transfer_id')::bigint
 cross join lateral(select bank_transfer_private.mutation_reason(h) reason) eligibility;
 return jsonb_set(result,'{rows}',rows);
end$$;
revoke all on function bank_transfer_private.mutation_reason(public.bank_transfer),bank_transfer_private.read_source(bigint),bank_transfer_private.lock_source(bigint,text,text,bigint[]),bank_transfer_private.save_existing(jsonb,bigint) from public,anon,authenticated,service_role;
revoke all on function public.bank_transfer_detail(bigint),public.update_bank_transfer(bigint,jsonb,text),public.void_bank_transfer(bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bank_transfer_detail(bigint),public.update_bank_transfer(bigint,jsonb,text),public.void_bank_transfer(bigint,text,text) to authenticated;
notify pgrst,'reload schema';
