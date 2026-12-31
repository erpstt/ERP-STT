-- Manual 1:N, N:1 and N:M matches. Existing individual source uniqueness,
-- audit triggers, account serialization and closed-period guards remain active.
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.bank_reconciliation_match
 add column match_group_id uuid,
 alter column bank_tran_id drop not null,
 alter column statement_line_id drop not null,
 add constraint bank_match_member_shape check(
  (bank_tran_id is not null or statement_line_id is not null)
  and(match_group_id is not null or(bank_tran_id is not null and statement_line_id is not null)));
create index bank_match_group_idx on public.bank_reconciliation_match(match_group_id) where match_group_id is not null;

-- Patch only the classic link branch; preserve every other source guard and ACL.
do $patch$ declare definition text;needle text;replacement text;begin
 definition:=pg_get_functiondef('reconciliation_private.protect_sources()'::regprocedure);
 needle:=$old$if tg_op<>'DELETE' and not exists(select 1 from public.bank_transaction b join public.bank_statement_line l on l.statement_line_id=new.statement_line_id join public.bank_statement s on s.statement_id=l.statement_id where b.bank_tran_id=new.bank_tran_id and b.bank_account_id=bank_key and s.bank_account_id=bank_key and b.tran_date<=d and l.bank_date<=d and reconciliation_private.finite(b.amount) and reconciliation_private.finite(l.amount) and abs(b.amount-l.amount)<.005) then raise exception using errcode='42501',message='Punteros, fechas o importes de punteo inconsistentes.';end if;$old$;
 replacement:=$new$if tg_op<>'DELETE' then
   if new.match_group_id is null then
    if not exists(select 1 from public.bank_transaction b join public.bank_statement_line l on l.statement_line_id=new.statement_line_id join public.bank_statement s on s.statement_id=l.statement_id where b.bank_tran_id=new.bank_tran_id and b.bank_account_id=bank_key and s.bank_account_id=bank_key and b.tran_date<=d and l.bank_date<=d and reconciliation_private.finite(b.amount) and reconciliation_private.finite(l.amount) and abs(b.amount-l.amount)<.005) then raise exception using errcode='42501',message='Punteros, fechas o importes de punteo inconsistentes.';end if;
   else
    if new.match_type<>'MANUAL' or(new.bank_tran_id is null and new.statement_line_id is null)
     or(new.bank_tran_id is not null and not exists(select 1 from public.bank_transaction b where b.bank_tran_id=new.bank_tran_id and b.bank_account_id=bank_key and b.tran_date<=d and b.tran_type<>'SALDO_INICIAL' and reconciliation_private.finite(b.amount)))
     or(new.statement_line_id is not null and not exists(select 1 from public.bank_statement_line l join public.bank_statement s using(statement_id) where l.statement_line_id=new.statement_line_id and s.bank_account_id=bank_key and s.statement_date<=d and l.bank_date<=d and reconciliation_private.finite(l.amount))) then
      raise exception using errcode='42501',message='Los miembros del punteo no corresponden a la cuenta y fecha.';
    end if;
   end if;
  end if;$new$;
 if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected classic source guard';end if;
 execute replace(definition,needle,replacement);
end$patch$;

create function reconciliation_private.validate_match_group() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare gid uuid;previous_gid uuid;book_total numeric;line_total numeric;book_count integer;line_count integer;rec_count integer;statement_count integer;valid boolean;
begin
 if tg_op<>'INSERT' then previous_gid:=old.match_group_id;end if;
 for gid in select distinct g from unnest(array[previous_gid,case when tg_op='DELETE' then null else new.match_group_id end])g where g is not null loop
  if not exists(select 1 from public.bank_reconciliation_match where match_group_id=gid)then continue;end if;
  select count(b.bank_tran_id),count(l.statement_line_id),count(distinct m.reconciliation_id),count(distinct l.statement_id),sum(b.amount),sum(l.amount),
   bool_and((m.bank_tran_id is null or b.bank_tran_id is not null and b.reconciliation_status='CONCILIADO' and reconciliation_private.finite(b.amount))
    and(m.statement_line_id is null or l.statement_line_id is not null and l.reconciliation_status='CONCILIADO' and reconciliation_private.finite(l.amount)))
   into book_count,line_count,rec_count,statement_count,book_total,line_total,valid
   from public.bank_reconciliation_match m left join public.bank_transaction b using(bank_tran_id)
   left join public.bank_statement_line l using(statement_line_id)where m.match_group_id=gid;
  if book_count<1 or line_count<1 or rec_count<>1 or statement_count<>1 or valid is distinct from true or abs(book_total-line_total)>=.005 then
   raise exception using errcode='PBM02',message='El grupo de conciliación debe conservar ambos lados completos y totales iguales.';
  end if;
 end loop;
 return null;
end$$;
revoke all on function reconciliation_private.validate_match_group()from public,anon,authenticated,service_role;
create constraint trigger bank_match_group_complete after insert or update or delete on public.bank_reconciliation_match
 deferrable initially deferred for each row execute function reconciliation_private.validate_match_group();

-- Canonical group snapshot shared by the read projection and both inverse paths.
-- Private, never exposed as a client RPC. Source arrays are sorted for fingerprints.
create function reconciliation_private.match_snapshot(p_match_id bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare target public.bank_reconciliation_match;rec public.bank_reconciliation;sid bigint;protected_date date;valid boolean;source_valid boolean;
 member_ids bigint[];book_ids bigint[];line_ids bigint[];book_total numeric;line_total numeric;statement_count integer;earliest date;
 members jsonb;books jsonb;lines jsonb;transactions jsonb;journals jsonb;quad_matches jsonb;quad_items jsonb;
begin
 select * into target from public.bank_reconciliation_match where match_id=p_match_id;
 if not found then raise exception using errcode='PBU01',message='El punteo ya no está disponible.';end if;
 select * into rec from public.bank_reconciliation where reconciliation_id=target.reconciliation_id;
 if not found then raise exception using errcode='PBU01',message='La conciliación del punteo ya no está disponible.';end if;
 sid:=reconciliation_private.bank_scope(rec.bank_account_id);
 select array_agg(m.match_id order by m.match_id),array_agg(m.bank_tran_id order by m.bank_tran_id)filter(where m.bank_tran_id is not null),
  array_agg(m.statement_line_id order by m.statement_line_id)filter(where m.statement_line_id is not null),jsonb_agg(to_jsonb(m)order by m.match_id),
  bool_and(m.reconciliation_id=rec.reconciliation_id)
 into member_ids,book_ids,line_ids,members,valid from public.bank_reconciliation_match m
 where(target.match_group_id is null and m.match_id=target.match_id)or(target.match_group_id is not null and m.match_group_id=target.match_group_id);
 valid:=coalesce(valid,false)and rec.status='ABIERTA'and rec.closed_at is null and cardinality(book_ids)>0 and cardinality(line_ids)>0;
 select max(d)into protected_date from(
  select r.reconciliation_date d from public.bank_reconciliation r where r.bank_account_id=rec.bank_account_id and r.status='CERRADA'
  union all select(make_date(q.period_year,q.period_month,1)+interval'1 month'-interval'1 day')::date from public.quadratic_bank_reconciliations q where q.bank_account_id=rec.bank_account_id and q.status in('approved','closed'))p;
 select coalesce(jsonb_agg(to_jsonb(b)order by b.bank_tran_id),'[]'),sum(b.amount),min(b.tran_date),
  coalesce(bool_and(b.bank_account_id=rec.bank_account_id and b.tran_type<>'SALDO_INICIAL'and b.tran_date<=rec.reconciliation_date
   and b.reconciliation_status='CONCILIADO'and reconciliation_private.finite(b.amount)
   and(b.transaction_id is null or exists(select 1 from public."transaction" t where t.transaction_id=b.transaction_id and t.subsidiary_id=sid))
   and not exists(select 1 from public.journal j where j.transaction_id=b.transaction_id and j.subsidiary_id is distinct from sid)
   and(select count(*)from public.bank_reconciliation_match x where x.bank_tran_id=b.bank_tran_id)=1),false)
 into books,book_total,earliest,source_valid from public.bank_transaction b where b.bank_tran_id=any(book_ids);
 valid:=coalesce(valid,false)and coalesce(source_valid,false)and jsonb_array_length(books)=cardinality(book_ids);
 select coalesce(jsonb_agg(to_jsonb(l)order by l.statement_line_id),'[]'),sum(l.amount),count(distinct l.statement_id),
  least(earliest,min(s.statement_date)),coalesce(bool_and(s.bank_account_id=rec.bank_account_id and s.statement_date<=rec.reconciliation_date
   and l.bank_date<=rec.reconciliation_date and l.reconciliation_status='CONCILIADO'and reconciliation_private.finite(l.amount)
   and(select count(*)from public.bank_reconciliation_match x where x.statement_line_id=l.statement_line_id)=1),false)
 into lines,line_total,statement_count,earliest,source_valid from public.bank_statement_line l join public.bank_statement s using(statement_id)
 where l.statement_line_id=any(line_ids);
 valid:=coalesce(valid,false)and coalesce(source_valid,false)and jsonb_array_length(lines)=cardinality(line_ids)and statement_count=1
  and abs(book_total-line_total)<.005 and(protected_date is null or protected_date<least(rec.reconciliation_date,earliest));
 select coalesce(jsonb_agg(to_jsonb(t)order by t.transaction_id),'[]')into transactions from public."transaction" t where t.transaction_id in(select b.transaction_id from public.bank_transaction b where b.bank_tran_id=any(book_ids));
 select coalesce(jsonb_agg(to_jsonb(j)order by j.journal_id),'[]')into journals from public.journal j where j.transaction_id in(select b.transaction_id from public.bank_transaction b where b.bank_tran_id=any(book_ids));
 select coalesce(jsonb_agg(to_jsonb(q)order by q.match_id),'[]')into quad_matches from public.quadratic_reconciliation_matches q where q.bank_tran_id=any(book_ids)or q.statement_line_id=any(line_ids);
 select coalesce(jsonb_agg(to_jsonb(q)order by q.item_id),'[]')into quad_items from public.quadratic_reconciliation_items q where q.bank_tran_id=any(book_ids)or q.statement_line_id=any(line_ids);
 valid:=coalesce(valid,false)and jsonb_array_length(quad_matches)=0 and jsonb_array_length(quad_items)=0;
 return jsonb_build_object('matchId',member_ids[1],'matchGroupId',target.match_group_id,'matchIds',to_jsonb(member_ids),
  'bankIds',coalesce(to_jsonb(book_ids),'[]'),'lineIds',coalesce(to_jsonb(line_ids),'[]'),'members',members,'books',coalesce(books,'[]'),'lines',coalesce(lines,'[]'),
  'transactions',transactions,'journals',journals,'quadraticMatches',quad_matches,'quadraticItems',quad_items,'reconciliation',to_jsonb(rec),
  'bookTotal',book_total,'lineTotal',line_total,'protectedDate',protected_date,'canUnmatch',valid);
end$$;
revoke all on function reconciliation_private.match_snapshot(bigint)from public,anon,authenticated,service_role;

create function public.match_bank_movements(p_bank_account_id bigint,p_cutoff date,p_bank_tran_ids bigint[],p_statement_line_ids bigint[]) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;rec_key bigint;gid uuid;book_total numeric;line_total numeric;earliest date;statement_count integer;member_ids bigint[];book_count integer;line_count integer;
begin
 sid:=reconciliation_private.access('banking:bank-reconciliations','edit');
 if p_bank_account_id is null or p_bank_account_id<=0 or p_cutoff is null or not isfinite(p_cutoff)
  or coalesce(cardinality(p_bank_tran_ids),0)not between 1 and 100 or coalesce(cardinality(p_statement_line_ids),0)not between 1 and 100
  or array_ndims(p_bank_tran_ids)<>1 or array_ndims(p_statement_line_ids)<>1
  or exists(select 1 from unnest(p_bank_tran_ids||p_statement_line_ids)v where v is null or v<=0)
  or(select count(distinct v)from unnest(p_bank_tran_ids)v)<>cardinality(p_bank_tran_ids)
  or(select count(distinct v)from unnest(p_statement_line_ids)v)<>cardinality(p_statement_line_ids)then
   raise exception using errcode='22023',message='Seleccione entre 1 y 100 movimientos distintos de cada lado.';
 end if;
 perform reconciliation_private.bank_scope(p_bank_account_id,p_cutoff,true);
 perform 1 from public.bank_transaction where bank_account_id=p_bank_account_id and bank_tran_id=any(p_bank_tran_ids)order by bank_tran_id for update;
 perform 1 from public.bank_statement where bank_account_id=p_bank_account_id and statement_id in(select statement_id from public.bank_statement_line where statement_line_id=any(p_statement_line_ids))order by statement_id for update;
 perform 1 from public.bank_statement_line l join public.bank_statement s using(statement_id)where s.bank_account_id=p_bank_account_id and l.statement_line_id=any(p_statement_line_ids)order by l.statement_line_id for update of l;
 select count(*),sum(b.amount),min(b.tran_date)into book_count,book_total,earliest from public.bank_transaction b
 where b.bank_tran_id=any(p_bank_tran_ids)and b.bank_account_id=p_bank_account_id and b.tran_date<=p_cutoff and b.tran_type<>'SALDO_INICIAL'
  and b.reconciliation_status='PENDIENTE_EN_TRANSITO'and reconciliation_private.finite(b.amount)
  and(b.transaction_id is null or exists(select 1 from public."transaction" t where t.transaction_id=b.transaction_id and t.subsidiary_id=sid))
  and not exists(select 1 from public.journal j where j.transaction_id=b.transaction_id and j.subsidiary_id is distinct from sid);
 select count(*),sum(l.amount),count(distinct s.statement_id),least(earliest,min(s.statement_date))into line_count,line_total,statement_count,earliest
 from public.bank_statement_line l join public.bank_statement s using(statement_id)
 where l.statement_line_id=any(p_statement_line_ids)and s.bank_account_id=p_bank_account_id and s.statement_date<=p_cutoff and l.bank_date<=p_cutoff
  and l.reconciliation_status='PENDIENTE'and reconciliation_private.finite(l.amount);
 if book_count<>cardinality(p_bank_tran_ids)or line_count<>cardinality(p_statement_line_ids)or statement_count<>1
  or exists(select 1 from public.bank_reconciliation_match m where m.bank_tran_id=any(p_bank_tran_ids)or m.statement_line_id=any(p_statement_line_ids))
  or exists(select 1 from public.quadratic_reconciliation_matches q where q.bank_tran_id=any(p_bank_tran_ids)or q.statement_line_id=any(p_statement_line_ids))
  or exists(select 1 from public.quadratic_reconciliation_items q where q.bank_tran_id=any(p_bank_tran_ids)or q.statement_line_id=any(p_statement_line_ids))then
   raise exception using errcode='PBM01',message='Los movimientos cambiaron o no están disponibles en la cuenta, extracto y fecha seleccionados.';
 end if;
 if abs(book_total-line_total)>=.005 then raise exception using errcode='PBM02',message='Los totales del ERP y del extracto deben coincidir.';end if;
 perform reconciliation_private.bank_scope(p_bank_account_id,least(p_cutoff,earliest),true);
 if not exists(select 1 from public.fiscal_periods fp join public.bank_account b on b.subsidiary_id=fp.subsidiary_id
  where b.bank_account_id=p_bank_account_id and p_cutoff between fp.start_date and fp.end_date and not fp.is_closed)then
  raise exception using errcode='55000',message='La fecha requiere un período contable abierto.';end if;
 rec_key:=reconciliation_private.ensure_open_bank_reconciliation(p_bank_account_id,p_cutoff);
 if greatest(book_count,line_count)>1 then gid:=gen_random_uuid();end if;
 with b as(select id,row_number()over(order by id)n from unnest(p_bank_tran_ids)b(id)),
 l as(select id,row_number()over(order by id)n from unnest(p_statement_line_ids)l(id)),inserted as(
  insert into public.bank_reconciliation_match(reconciliation_id,bank_tran_id,statement_line_id,match_type,matched_by,match_group_id)
   select rec_key,b.id,l.id,'MANUAL',public.app_user_id(),gid from b full join l using(n)returning match_id
 )select array_agg(match_id order by match_id)into member_ids from inserted;
 update public.bank_transaction set reconciliation_status='CONCILIADO'where bank_tran_id=any(p_bank_tran_ids);
 update public.bank_statement_line set reconciliation_status='CONCILIADO'where statement_line_id=any(p_statement_line_ids);
 perform public.record_system_event('BANK_RECONCILIATION_MATCH','bank-reconciliation','Movimientos conciliados por sus totales.','EXITOSA',jsonb_build_object(
  'actor',public.resolve_audit_actor(),'userId',public.app_user_id(),'subsidiaryId',sid,'bankAccountId',p_bank_account_id,'cutoff',p_cutoff,
  'matchGroupId',gid,'matchIds',member_ids,'bankTransactionIds',p_bank_tran_ids,'statementLineIds',p_statement_line_ids,'bookTotal',book_total,'statementTotal',line_total));
 return jsonb_build_object('success',true,'bankAccountId',p_bank_account_id,'cutoff',p_cutoff,'matchId',member_ids[1],'matchGroupId',gid,
  'reconciliationId',rec_key,'erpCount',book_count,'statementCount',line_count,'bookTotal',book_total,'statementTotal',line_total);
end$$;
revoke all on function public.match_bank_movements(bigint,date,bigint[],bigint[])from public,anon,authenticated,service_role;
grant execute on function public.match_bank_movements(bigint,date,bigint[],bigint[])to authenticated;

create or replace function public.unmatch_bank_reconciliation(p_bank_account_id bigint,p_cutoff date,p_match_id bigint)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;snapshot jsonb;member_ids bigint[];book_ids bigint[];line_ids bigint[];affected integer;rec_key bigint;
begin
 sid:=reconciliation_private.access('banking:bank-reconciliations','edit');
 if p_bank_account_id is null or p_bank_account_id<=0 or p_match_id is null or p_match_id<=0 or p_cutoff is null or not isfinite(p_cutoff)then
  raise exception using errcode='22023',message='Indique cuenta, fecha y punteo válidos.';end if;
 perform reconciliation_private.bank_scope(p_bank_account_id,p_cutoff,true);
 select r.reconciliation_id into rec_key from public.bank_reconciliation r join public.bank_reconciliation_match m using(reconciliation_id)
 where m.match_id=p_match_id and r.bank_account_id=p_bank_account_id and r.reconciliation_date=p_cutoff for update of r;
 if not found then raise exception using errcode='PBU01',message='El punteo cambió o ya no está disponible.';end if;
 snapshot:=reconciliation_private.match_snapshot(p_match_id);
 if(snapshot->>'canUnmatch')::boolean is distinct from true then raise exception using errcode='PBU01',message='El grupo está protegido o sus fuentes cambiaron. Actualice la conciliación.';end if;
 select array_agg(v::bigint)into member_ids from jsonb_array_elements_text(snapshot->'matchIds')v;
 select array_agg(v::bigint)into book_ids from jsonb_array_elements_text(snapshot->'bankIds')v;
 select array_agg(v::bigint)into line_ids from jsonb_array_elements_text(snapshot->'lineIds')v;
 perform 1 from public.bank_reconciliation_match where match_id=any(member_ids)order by match_id for update;
 perform 1 from public.bank_transaction where bank_tran_id=any(book_ids)order by bank_tran_id for update;
 perform 1 from public.bank_statement where statement_id in(select statement_id from public.bank_statement_line where statement_line_id=any(line_ids))order by statement_id for update;
 perform 1 from public.bank_statement_line where statement_line_id=any(line_ids)order by statement_line_id for update;
 snapshot:=reconciliation_private.match_snapshot(p_match_id);
 if(snapshot->>'canUnmatch')::boolean is distinct from true then raise exception using errcode='PBU01',message='El grupo está protegido o sus fuentes cambiaron. Actualice la conciliación.';end if;
 delete from public.bank_reconciliation_match where match_id=any(member_ids);
 get diagnostics affected=row_count;
 if affected<>cardinality(member_ids)then raise exception using errcode='PBU01',message='El grupo cambió; no se deshizo ninguno.';end if;
 update public.bank_transaction set reconciliation_status='PENDIENTE_EN_TRANSITO'where bank_tran_id=any(book_ids)and reconciliation_status='CONCILIADO';
 get diagnostics affected=row_count;
 if affected<>cardinality(book_ids)then raise exception using errcode='PBU01',message='Los movimientos cambiaron; no se deshizo ninguno.';end if;
 update public.bank_statement_line set reconciliation_status='PENDIENTE'where statement_line_id=any(line_ids)and reconciliation_status='CONCILIADO';
 get diagnostics affected=row_count;
 if affected<>cardinality(line_ids)then raise exception using errcode='PBU01',message='El extracto cambió; no se deshizo ninguno.';end if;
 perform public.record_system_event('BANK_RECONCILIATION_UNMATCH','bank-reconciliation','Punteo completo deshecho por un usuario autorizado.','EXITOSA',jsonb_build_object(
  'actor',public.resolve_audit_actor(),'userId',public.app_user_id(),'subsidiaryId',sid,'bankAccountId',p_bank_account_id,'cutoff',p_cutoff,'before',snapshot,
  'after',jsonb_build_object('bankTransactionIds',book_ids,'statementLineIds',line_ids,'bankStatus','PENDIENTE_EN_TRANSITO','statementStatus','PENDIENTE')));
 return jsonb_build_object('success',true,'bankAccountId',p_bank_account_id,'cutoff',p_cutoff,'matchId',p_match_id,'reconciliationId',rec_key,
  'matchIds',member_ids,'bankTransactionId',book_ids[1],'statementLineId',line_ids[1],
  'statementId',(snapshot#>>'{lines,0,statement_id}')::bigint,'bankTransactionIds',book_ids,'statementLineIds',line_ids);
end$$;

-- Keep the current report's outer authorization, closing context and capability
-- projection; replace only its match metadata CTEs, shared by both list sides.
do $projection$ declare definition text;start_at integer;end_at integer;replacement text;legacy text;needle text;begin
 definition:=pg_get_functiondef('public.run_bank_reconciliation_report(jsonb)'::regprocedure);
 start_at:=strpos(definition,'),matched_sources as materialized(');
 end_at:=strpos(definition,'select report_source.payload||jsonb_build_object(');
 if start_at=0 or end_at<=start_at then raise exception 'Unexpected match metadata projection';end if;
 legacy:=substring(definition from start_at for end_at-start_at);
 needle:='where r.bank_account_id=p.bank_id and bt.bank_account_id=p.bank_id and st.bank_account_id=p.bank_id';
 if(length(legacy)-length(replace(legacy,needle,'')))/length(needle)<>1 then raise exception 'Unexpected legacy match scope';end if;
 legacy:=replace(legacy,needle,'where m.match_group_id is null and r.bank_account_id=p.bank_id and bt.bank_account_id=p.bank_id and st.bank_account_id=p.bank_id');
 legacy:=replace(replace(legacy,'erp_metadata as(','legacy_erp_metadata as('),'statement_metadata as(','legacy_statement_metadata as(');
 replacement:=$new$,visible_groups as materialized(
   select distinct(select min(g.match_id)from public.bank_reconciliation_match g where g.match_group_id=m.match_group_id)match_id
   from public.bank_reconciliation_match m join public.bank_reconciliation r using(reconciliation_id)cross join params p
   where m.match_group_id is not null and r.bank_account_id=p.bank_id and(m.bank_tran_id in(select nullif(payload->>'id','')::bigint from erp_rows)
    or m.statement_line_id in(select nullif(payload->>'statement_line_id','')::bigint from statement_rows))
  ),match_states as materialized(
   select reconciliation_private.match_snapshot(match_id)state from visible_groups
  ),erp_metadata as(
   select l.*,1 erp_count,1 statement_count from legacy_erp_metadata l
   union all
   select v::bigint bank_tran_id,(s.state->>'matchId')::bigint match_id,(s.state#>>'{reconciliation,reconciliation_id}')::bigint reconciliation_id,
    (s.state#>>'{reconciliation,reconciliation_date}')::date reconciliation_cutoff,
    p.can_edit and(s.state->>'canUnmatch')::boolean can_unmatch,jsonb_array_length(s.state->'bankIds')erp_count,jsonb_array_length(s.state->'lineIds')statement_count
   from match_states s cross join params p cross join lateral jsonb_array_elements_text(s.state->'bankIds')v
  ),statement_metadata as(
   select l.*,1 erp_count,1 statement_count from legacy_statement_metadata l
   union all
   select v::bigint statement_line_id,(s.state->>'matchId')::bigint match_id,(s.state#>>'{reconciliation,reconciliation_id}')::bigint reconciliation_id,
    (s.state#>>'{reconciliation,reconciliation_date}')::date reconciliation_cutoff,
    p.can_edit and(s.state->>'canUnmatch')::boolean can_unmatch,jsonb_array_length(s.state->'bankIds')erp_count,jsonb_array_length(s.state->'lineIds')statement_count
   from match_states s cross join params p cross join lateral jsonb_array_elements_text(s.state->'lineIds')v
  )
  $new$;
 definition:=substring(definition from 1 for start_at-1)||legacy||replacement||substring(definition from end_at);
 if(length(definition)-length(replace(definition,'''match_id'',m.match_id,','')))/length('''match_id'',m.match_id,')<>2 then raise exception 'Unexpected two-sided metadata boundary';end if;
 execute replace(definition,'''match_id'',m.match_id,','''match_id'',m.match_id,''match_erp_count'',m.erp_count,''match_statement_count'',m.statement_count,');
end$projection$;

create or replace function reconciliation_private.unmatch_all_snapshot(p_bank_account_id bigint,p_cutoff date,p_statement_id bigint)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=reconciliation_private.access('banking:bank-reconciliations','edit');statement_row public.bank_statement;context jsonb;
 members jsonb;groups jsonb;fingerprint text;count_matches integer;eligible boolean;reason text;currency_key bigint;currency_code_value text;protected_date date;
begin
 perform reconciliation_private.bank_scope(p_bank_account_id);
 context:=jsonb_build_object('userId',public.app_user_id(),'roleId',public.app_active_role_id(),'subsidiaryId',sid,'sessionId',public.app_session_id());
 if nullif(context->>'sessionId','')is null then raise exception using errcode='42501',message='Seleccione una sesión autorizada.';end if;
 select * into statement_row from public.bank_statement where statement_id=p_statement_id and bank_account_id=p_bank_account_id and statement_date=p_cutoff;
 if not found then reason:='No existe un extracto único en la cuenta y fecha seleccionadas.';end if;
 select b.currency_id,c.currency_code into currency_key,currency_code_value from public.bank_account b join public.currencies c using(currency_id)where b.bank_account_id=p_bank_account_id and b.subsidiary_id=sid;
 if currency_key is null or currency_code_value is null then reason:='La moneda de la cuenta bancaria no está disponible.';end if;
 select max(d)into protected_date from(
  select r.reconciliation_date d from public.bank_reconciliation r where r.bank_account_id=p_bank_account_id and r.status='CERRADA'
  union all select(make_date(q.period_year,q.period_month,1)+interval'1 month'-interval'1 day')::date from public.quadratic_bank_reconciliations q where q.bank_account_id=p_bank_account_id and q.status in('approved','closed'))p;
 with targets as materialized(
  select distinct case when m.match_group_id is null then m.match_id else(select min(g.match_id)from public.bank_reconciliation_match g where g.match_group_id=m.match_group_id)end match_id
  from public.bank_reconciliation_match m join public.bank_statement_line l using(statement_line_id)where l.statement_id=statement_row.statement_id
 ),states as materialized(select reconciliation_private.match_snapshot(match_id)snapshot from targets),canonical as materialized(
  select snapshot||jsonb_build_object('match',snapshot->'members'->0)member from states
 ),grouped as(
  select(member#>>'{reconciliation,reconciliation_id}')::bigint reconciliation_id,(member#>>'{reconciliation,reconciliation_date}')::date owner_cutoff,
   count(*)match_count,sum((member->>'lineTotal')::numeric)net_amount from canonical group by reconciliation_id,owner_cutoff
 )select count(*),coalesce(jsonb_agg(member order by(member->>'matchId')::bigint),'[]'),
  coalesce(bool_and((member->>'canUnmatch')::boolean and not exists(select 1 from jsonb_array_elements(member->'lines')l where(l->>'statement_id')::bigint<>p_statement_id)),false),
  coalesce((select jsonb_agg(jsonb_build_object('reconciliationId',reconciliation_id,'cutoff',owner_cutoff,'matchCount',match_count,
   'currencyId',currency_key,'currencyCode',currency_code_value,'netAmount',net_amount::text)order by owner_cutoff,reconciliation_id)from grouped),'[]')
 into count_matches,members,eligible,groups from canonical;
 if reason is null then
  if count_matches=0 then reason:='El extracto seleccionado no tiene punteos para deshacer.';
  elsif not eligible then reason:='Uno o más punteos están protegidos o sus fuentes cambiaron. No se deshará ninguno.';end if;
 end if;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('version',2,'scope','BANK_STATEMENT','context',context,'bankAccountId',p_bank_account_id,
  'cutoff',p_cutoff,'statement',to_jsonb(statement_row),'currencyId',currency_key,'protectedDate',protected_date,'members',members)::text,'UTF8')),'hex');
 return jsonb_build_object('view',jsonb_build_object('scope','BANK_STATEMENT','bankAccountId',p_bank_account_id,'cutoff',p_cutoff,'statementId',statement_row.statement_id,
  'statementDate',statement_row.statement_date,'scopeId',statement_row.statement_id,'scopeLabel','Extracto del '||to_char(p_cutoff,'DD/MM/YYYY'),
  'matchCount',count_matches,'groups',groups,'fingerprint',fingerprint,'canUnmatch',reason is null,'blockedReason',reason),'members',members);
end$$;

-- Existing bulk inverse calls the single inverse once per canonical group.
-- Its authorization, fingerprint, transaction and all-or-nothing checks remain.
notify pgrst,'reload schema';
