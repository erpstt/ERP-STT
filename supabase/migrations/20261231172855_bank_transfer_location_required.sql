-- Only location metadata changes. Historical repairs use the existing audited
-- correction engine; no financial repost, period reopening or weakened FK.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function bank_transfer_private.resolve_location(p_subsidiary_id bigint,p_location_id bigint)
returns bigint language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare selected_id bigint;available_count integer;
begin
 if p_location_id is not null then
  if not exists(select 1 from public.location_subsidiaries s join public.locations l using(location_id)
   where s.subsidiary_id=p_subsidiary_id and s.location_id=p_location_id)then
   raise exception using errcode='42501',message='La ubicación no está habilitada para esta subsidiaria.';end if;
  return p_location_id;
 end if;
 select count(*),min(s.location_id)into available_count,selected_id
 from public.location_subsidiaries s join public.locations l using(location_id)where s.subsidiary_id=p_subsidiary_id;
 if available_count<>1 then raise exception using errcode='22023',message='Seleccione una ubicación habilitada para la transferencia.';end if;
 return selected_id;
end$$;
revoke all on function bank_transfer_private.resolve_location(bigint,bigint)from public,anon,authenticated,service_role;

create function bank_transfer_private.enforce_line_location()returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j public.journal;
begin
 select *into j from public.journal where journal_id=new.journal_id;
 if j.journal_type='Transferencia bancaria' then
  new.location_id:=bank_transfer_private.resolve_location(j.subsidiary_id,coalesce(new.location_id,j.location_id));
  if j.location_id is not null and new.location_id<>j.location_id then
   raise exception using errcode='22023',message='Las partidas deben conservar la ubicación de la transferencia.';end if;
 end if;
 return new;
end$$;
revoke all on function bank_transfer_private.enforce_line_location()from public,anon,authenticated,service_role;
create trigger bank_transfer_line_location before insert or update of journal_id,location_id on public.journal_line
for each row execute function bank_transfer_private.enforce_line_location();

-- Exact anchors preserve deployed financial calculations and permission checks.
do $patch$declare definition text;patch record;begin
 for patch in select *from(values
 ('bank_transfer_private.create_bank_transfer(jsonb)',
  'fx_account bigint;fee_account bigint;',
  'fx_account bigint;fee_account bigint;selected_location bigint;'),
 ('bank_transfer_private.create_bank_transfer(jsonb)',
  'if sid is null then raise exception',
  'selected_location:=bank_transfer_private.resolve_location(sid,nullif(p_payload->>''locationId'','''')::bigint);if sid is null then raise exception'),
 ('bank_transfer_private.create_bank_transfer(jsonb)',
  'journal_type,total_debit,total_credit,status) values',
  'journal_type,total_debit,total_credit,status,location_id) values'),
 ('bank_transfer_private.create_bank_transfer(jsonb)',
  '''CONTABILIZADO'') returning journal_id into jid;',
  '''CONTABILIZADO'',selected_location) returning journal_id into jid;'),
 ('bank_transfer_private.save_existing(jsonb,bigint)',
  'original public.bank_transfer;',
  'original public.bank_transfer;selected_location bigint;'),
 ('bank_transfer_private.save_existing(jsonb,bigint)',
  'select * into strict original from public.bank_transfer where transfer_id=p_transfer_id;',
  'select * into strict original from public.bank_transfer where transfer_id=p_transfer_id;selected_location:=bank_transfer_private.resolve_location(sid,coalesce(nullif(p_payload->>''locationId'','''')::bigint,(select location_id from public.journal where journal_id=original.journal_id)));'),
 ('bank_transfer_private.save_existing(jsonb,bigint)',
  'update public.journal set journal_date=d,',
  'update public.journal set location_id=selected_location,journal_date=d,'),
 ('public.bank_transfer_options()',
  'return bank_transfer_private.bank_transfer_options()||',
  'return bank_transfer_private.bank_transfer_options()||jsonb_build_object(''locations'',(select coalesce(jsonb_agg(jsonb_build_object(''id'',l.location_id,''name'',l.name)order by l.name,l.location_id),''[]''::jsonb)from public.locations l join public.location_subsidiaries s using(location_id)where s.subsidiary_id=public.active_subsidiary_id()))||'),
 ('public.bank_transfer_detail(bigint)',
  '''header'',to_jsonb(h)||jsonb_build_object(',
  '''header'',to_jsonb(h)||jsonb_build_object(''location_id'',(select location_id from public.journal where journal_id=h.journal_id),'),
 ('public.void_bank_transfer(bigint,text,text)',
  'status,reversed_from_journal_id)',
  'status,reversed_from_journal_id,location_id)'),
 ('public.void_bank_transfer(bigint,text,text)',
  '''CONTABILIZADO'',j.journal_id) returning journal_id',
  '''CONTABILIZADO'',j.journal_id,j.location_id) returning journal_id'),
 ('public.void_bank_transfer(bigint,text,text)',
  'insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,note)',
  'insert into public.journal_line(journal_id,account_id,debit,credit,debit_fx,credit_fx,location_id,note)'),
 ('public.void_bank_transfer(bigint,text,text)',
  'select new_jid,account_id,credit,debit,credit_fx,debit_fx,',
  'select new_jid,account_id,credit,debit,credit_fx,debit_fx,coalesce(location_id,j.location_id,bank_transfer_private.resolve_location(h.subsidiary_id,null)),')
 )p(signature,needle,replacement)loop
  definition:=pg_get_functiondef(patch.signature::regprocedure);
  if(length(definition)-length(replace(definition,patch.needle,'')))/length(patch.needle)<>1 then
   raise exception 'Unexpected location patch boundary in %: %',patch.signature,patch.needle;end if;
  execute replace(definition,patch.needle,patch.replacement);
 end loop;
end$patch$;

-- Extend administrative correction only to a proven, approved transfer's FX
-- loss line. Source/bank/ledger snapshots must remain byte-for-byte identical.
create function journal_location_correction_private.is_approved_transfer(p_journal_id bigint)returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select count(*)=1 from public.bank_transfer b
 join public.journal j on j.journal_id=b.journal_id and j.transaction_id=b.transaction_id and j.subsidiary_id=b.subsidiary_id
 join public."transaction"t on t.transaction_id=b.transaction_id and t.subsidiary_id=b.subsidiary_id
 join public.bank_account src on src.bank_account_id=b.from_account_id and src.subsidiary_id=b.subsidiary_id
 join public.bank_account dst on dst.bank_account_id=b.to_account_id and dst.subsidiary_id=b.subsidiary_id
 where j.journal_id=p_journal_id and j.journal_type='Transferencia bancaria' and j.status='CONTABILIZADO'
  and b.status='APROBADA' and b.reversal_journal_id is null and b.from_account_id<>b.to_account_id
$$;
revoke all on function journal_location_correction_private.is_approved_transfer(bigint)from public,anon,authenticated,service_role;

do $patch$declare definition text;patch record;previous_signature text;begin
 for patch in select *from(values
 ('journal_location_correction_private.controls(bigint,bigint)',
  '''journal'',md5(to_jsonb(j)::text),',
  '''transfer'',(select md5(coalesce(string_agg(to_jsonb(b)::text,''''order by b.transfer_id),''''))from public.bank_transfer b where b.journal_id=j.journal_id),''journal'',md5(to_jsonb(j)::text),'),
 ('journal_location_correction_private.controls(bigint,bigint)',
  'select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id',
  'select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id union select b.from_account_id from public.bank_transfer b where b.journal_id=j.journal_id union select b.to_account_id from public.bank_transfer b where b.journal_id=j.journal_id'),
 ('journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)',
  'perform 1 from public.bank_account b where',
  'perform 1 from public.bank_transfer b where b.journal_id=j.journal_id for update;perform 1 from public.bank_account b where'),
 ('journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)',
  'select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id',
  'select c.bank_account_id from public.bank_check c where c.journal_id=j.journal_id union select b.from_account_id from public.bank_transfer b where b.journal_id=j.journal_id union select b.to_account_id from public.bank_transfer b where b.journal_id=j.journal_id'),
 ('journal_location_correction_private.apply_correction(bigint,bigint,bigint,text,text,bigint,bigint)',
  'if j.status<>''CONTABILIZADO''or not exists(',
  'if journal_location_correction_private.is_approved_transfer(j.journal_id)then if not exists(select 1 from public.chart_accounts a where a.account_id=l.account_id and a.account_number=''632001'')then raise exception using errcode=''55000'',message=''Seleccione la partida de pérdida cambiaria realizada.'';end if;elsif j.status<>''CONTABILIZADO''or not exists('),
 ('public.journal_line_location_correction_options(bigint)',
  'if j.status<>''CONTABILIZADO''or not exists(',
  'if not journal_location_correction_private.is_approved_transfer(j.journal_id)and(j.status<>''CONTABILIZADO''or not exists('),
 ('public.journal_line_location_correction_options(bigint)',
  'r.estado=''APLICADO'')then',
  'r.estado=''APLICADO''))then'),
 ('public.journal_line_location_correction_options(bigint)',
  'and a.category in(''Costo'',''Gasto'')),',
  'and a.category in(''Costo'',''Gasto'')and(not journal_location_correction_private.is_approved_transfer(j.journal_id)or a.account_number=''632001'')),')
 )p(signature,needle,replacement)loop
  if previous_signature is distinct from patch.signature then
   if previous_signature is not null then execute definition;end if;
   definition:=pg_get_functiondef(patch.signature::regprocedure);previous_signature:=patch.signature;end if;
  if(length(definition)-length(replace(definition,patch.needle,'')))/length(patch.needle)<>1 then
   raise exception 'Unexpected correction patch boundary in %: %',patch.signature,patch.needle;end if;
  definition:=replace(definition,patch.needle,patch.replacement);
 end loop;execute definition;
end$patch$;
notify pgrst,'reload schema';
