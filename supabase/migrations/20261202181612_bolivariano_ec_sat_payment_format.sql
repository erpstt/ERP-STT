-- Banco Bolivariano SAT, Table 4 (current layout), pages 14-16 of the
-- customer-supplied ECUADOR BANCO BOLIVARIANO.pdf. No payment is executed here.
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.bank_payment_formats drop constraint bank_payment_formats_file_extension_check;
alter table public.bank_payment_formats add constraint bank_payment_formats_file_extension_check check(file_extension in('.txt','.csv','.xml','.biz'));
alter table public.suppliers drop constraint suppliers_payment_id_type_allowed;
alter table public.suppliers add constraint suppliers_payment_id_type_allowed check(payment_id_type is null or payment_id_type in('F','J','DIMEX','NITE','C','R','P'));
-- Extend only the existing supplier identification allowlist. Preserve the
-- protected entity writer's identity, permissions, bank and subsidiary checks.
do $$declare target regprocedure:=to_regprocedure('entity_master_private.save_entity_master(text,jsonb,bigint)');definition text;patched text;begin
 if target is not null then
  definition:=pg_get_functiondef(target);patched:=replace(definition,'not in(''F'',''J'',''DIMEX'',''NITE'')','not in(''F'',''J'',''DIMEX'',''NITE'',''C'',''R'',''P'')');
  if patched=definition then raise exception 'La validación de identificación del proveedor cambió; revise la migración.';end if;
  execute patched;
 end if;
end$$;

create table payment_batch_private.bolivariano_settings(
 bank_account_id bigint primary key references public.bank_account(bank_account_id),
 company_code text not null check(company_code~'^[0-9]{5}$' and company_code<>'00000'),
 file_prefix text not null check(file_prefix~'^[A-Z0-9]{8}$'),
 sub_company_code text check(sub_company_code~'^[0-9]{6}$'),
 payment_reason text not null default 'RPA' check(payment_reason in('RPA','VIA','COM','HON','DTE','DQU','AUT','ANT','PRE','UTI','REE','BON','DCU')),
 ruc_type text check(ruc_type in('C','R')),
 extended_codes_confirmed boolean not null default false,
 revision bigint not null default 1,
 updated_by bigint not null references public.users(user_id),updated_at timestamptz not null default now()
);
create table payment_batch_private.bolivariano_bank_codes(
 bank_id bigint primary key references public.banks(bank_id),sat_code text not null check(sat_code~'^[0-9]{1,5}$' and sat_code::integer>0),
 source_reference text not null
);
create table payment_batch_private.bolivariano_destinations(
 batch_item_id bigint primary key references public.payment_batch_items(batch_item_id),
 destination jsonb not null check(jsonb_typeof(destination)='object')
);
alter table payment_batch_private.bolivariano_settings enable row level security;
alter table payment_batch_private.bolivariano_bank_codes enable row level security;
alter table payment_batch_private.bolivariano_destinations enable row level security;
revoke all on payment_batch_private.bolivariano_settings,payment_batch_private.bolivariano_bank_codes,payment_batch_private.bolivariano_destinations from public,anon,authenticated,service_role;

-- Map ERP bank keys to the SAT codes in the supplied Annex 2. These are not
-- the ERP's bank_id values and no bank account is changed by this mapping.
insert into payment_batch_private.bolivariano_bank_codes(bank_id,sat_code,source_reference)
select b.bank_id,m.sat,'Manual Banco Bolivariano, Anexo 2, págs. 24-27'
from public.banks b join public.countries c using(country_id)
join(values('BOLI_EC','34'),('GYE_EC','17'),('AUSTRO_EC','35'),('PICH_EC','10'),('INTER_EC','32'),('PACI_EC','30'),('PRODU_EC','36'),('PROCRED_EC','87'),('JEEP_EC','6'))m(code,sat) on b.bank_code=m.code
where c.country_code_iso2='EC';

create function payment_batch_private.bolivariano_payer(account_id bigint) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from public.bank_account a join public.banks b using(bank_id) join public.countries c on c.country_id=a.country_id
 join payment_batch_private.bolivariano_bank_codes code on code.bank_id=b.bank_id
 where a.bank_account_id=$1 and b.country_id=a.country_id and c.country_code_iso2='EC' and code.sat_code='34')
$$;

create function payment_batch_private.bolivariano_settings_dto(account_id bigint) returns jsonb
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object('companyCode',company_code,'filePrefix',file_prefix,'subCompanyCode',sub_company_code,'paymentReason',payment_reason,
 'rucType',ruc_type,'extendedCodesConfirmed',extended_codes_confirmed,'revision',revision)
 from payment_batch_private.bolivariano_settings where bank_account_id=account_id
$$;

create function public.payment_batch_save_bank_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=payment_batch_private.access('manage');a public.bank_account%rowtype;v_revision bigint;settings payment_batch_private.bolivariano_settings%rowtype;
begin
 select * into a from public.bank_account where bank_account_id=(p->>'bankAccountId')::bigint and subsidiary_id=sid and not coalesce(is_credit_card,false) for update;
 if a.bank_account_id is null or not payment_batch_private.bolivariano_payer(a.bank_account_id)
 or not exists(select 1 from public.subsidiaries where subsidiary_id=sid and country_id=a.country_id)
 or not exists(select 1 from public.currencies where currency_id=a.currency_id and currency_code='USD') then
  raise exception using errcode='42501',message='La cuenta Bolivariano no está disponible para esta subsidiaria.';
 end if;
 if coalesce(p->>'companyCode','')!~'^[0-9]{5}$' or p->>'companyCode'='00000' or coalesce(p->>'filePrefix','')!~'^[A-Z0-9]{8}$'
 or(nullif(p->>'subCompanyCode','') is not null and p->>'subCompanyCode'!~'^[0-9]{6}$')
 or coalesce(p->>'paymentReason','RPA') not in('RPA','VIA','COM','HON','DTE','DQU','AUT','ANT','PRE','UTI','REE','BON','DCU')
 or(nullif(p->>'rucType','') is not null and p->>'rucType' not in('C','R'))
 or jsonb_typeof(p->'extendedCodesConfirmed') is distinct from 'boolean' then
  raise exception using errcode='22023',message='Revise los códigos y la configuración SAT.';
 end if;
 select * into settings from payment_batch_private.bolivariano_settings where bank_account_id=a.bank_account_id for update;
 if coalesce(settings.revision,0)<>coalesce((p->>'revision')::bigint,0) then raise exception using errcode='40001',message='La configuración bancaria cambió. Actualice antes de guardar.';end if;
 insert into payment_batch_private.bolivariano_settings(bank_account_id,company_code,file_prefix,sub_company_code,payment_reason,ruc_type,extended_codes_confirmed,updated_by)
 values(a.bank_account_id,p->>'companyCode',p->>'filePrefix',nullif(p->>'subCompanyCode',''),coalesce(p->>'paymentReason','RPA'),nullif(p->>'rucType',''),(p->>'extendedCodesConfirmed')::boolean,public.app_user_id())
 on conflict(bank_account_id) do update set company_code=excluded.company_code,file_prefix=excluded.file_prefix,sub_company_code=excluded.sub_company_code,
 payment_reason=excluded.payment_reason,ruc_type=excluded.ruc_type,extended_codes_confirmed=excluded.extended_codes_confirmed,
 revision=bolivariano_settings.revision+1,updated_by=excluded.updated_by,updated_at=now()
 returning revision into v_revision;
 return jsonb_build_object('saved',true,'revision',v_revision);
end$$;

create function payment_batch_private.ec_cedula_valid(value text) returns boolean
language plpgsql immutable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare sum_digits integer:=0;n integer;i integer;
begin
 if value!~'^[0-9]{10}$' or value='0000000000' then return false;end if;
 for i in 1..9 loop n:=substr(value,i,1)::integer;if i%2=1 then n:=n*2;if n>9 then n:=n-9;end if;end if;sum_digits:=sum_digits+n;end loop;
 return (10-sum_digits%10)%10=right(value,1)::integer;
end$$;

create function payment_batch_private.bolivariano_destination(supplier_id bigint,slot text,currency_id bigint,ruc_type text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=asset_posting_private.identity();s public.suppliers%rowtype;d jsonb;v_bank_id bigint;account_no text;account_type text;account_currency bigint;
 code text;bank_name text;tax_id text;id_type text;beneficiary_code text;errors text[]:=array[]::text[];
begin
 if slot not in('primary','secondary') or slot is null then raise exception using errcode='22023',message='Seleccione una cuenta principal o secundaria.';end if;
 select * into s from public.suppliers x where x.supplier_id=bolivariano_destination.supplier_id and not coalesce((to_jsonb(x)->>'is_inactive')::boolean,false)
 and(x.primary_subsidiary_id=sid or exists(select 1 from public.entity_subsidiaries e where e.supplier_id=x.supplier_id and e.subsidiary_id=sid));
 if s.supplier_id is null then raise exception using errcode='42501',message='El proveedor no está disponible en la subsidiaria.';end if;
 d:=to_jsonb(s);
 if slot='primary' then v_bank_id:=nullif(d->>'payment_bank_id','')::bigint;account_no:=btrim(d->>'payment_account_number');account_type:=d->>'payment_account_type';account_currency:=nullif(d->>'payment_currency_id','')::bigint;
 else v_bank_id:=nullif(d->>'secondary_payment_bank_id','')::bigint;account_no:=btrim(d->>'secondary_payment_account_number');account_type:=d->>'secondary_payment_account_type';account_currency:=nullif(d->>'secondary_payment_currency_id','')::bigint;end if;
 select bc.sat_code,b.bank_name into code,bank_name from public.banks b join public.countries c using(country_id)
 left join payment_batch_private.bolivariano_bank_codes bc using(bank_id) where b.bank_id=v_bank_id and c.country_code_iso2='EC';
 if code is null then errors:=array_append(errors,'El banco del beneficiario no tiene código SAT de Ecuador configurado.');end if;
 if account_currency is distinct from currency_id then errors:=array_append(errors,'La moneda de la cuenta del beneficiario debe coincidir con USD.');end if;
 if account_type is null or account_type not in('Ahorros','Corriente') then errors:=array_append(errors,'Complete el tipo de cuenta: Ahorros o Corriente.');end if;
 if account_no is null or account_no!~(case when code='34' then '^[0-9]{10}$' else '^[0-9]{1,18}$' end) or account_no~'^0+$' then errors:=array_append(errors,'Revise el número de cuenta: diez dígitos en Bolivariano, hasta dieciocho en otros bancos.');end if;
 tax_id:=upper(regexp_replace(btrim(s.tax_id),'[ .-]','','g'));
 id_type:=case when s.payment_id_type in('C','P','R') then s.payment_id_type when tax_id~'^[0-9]{10}$' then 'C' when tax_id~'^[0-9]{13}$' then 'R' else '' end;
 if tax_id is null or tax_id='' then errors:=array_append(errors,'Complete la identificación del beneficiario.');
 elsif id_type='C' and not payment_batch_private.ec_cedula_valid(tax_id) then errors:=array_append(errors,'La cédula del beneficiario no tiene diez dígitos y verificador válido.');
 elsif id_type='R' and (tax_id!~'^[0-9]{13}$' or tax_id~'^0+$') then errors:=array_append(errors,'El RUC del beneficiario debe tener trece dígitos.');
 elsif id_type='P' and (tax_id!~'^[A-Z0-9]{1,14}$' or tax_id~'^0+$') then errors:=array_append(errors,'Revise el pasaporte del beneficiario, de hasta catorce caracteres.');
 elsif id_type='' or id_type is null then errors:=array_append(errors,'Configure Cédula, RUC o Pasaporte para la identificación del beneficiario.');end if;
 if id_type='R' and coalesce(ruc_type,'') not in('C','R') then errors:=array_append(errors,'Configure el tipo de identificación RUC confirmado con el banco: R o C.');end if;
 beneficiary_code:=coalesce(nullif(s.supplier_number,''),s.supplier_id::text);
 if beneficiary_code!~'^[A-Za-z0-9 /_-]{1,18}$' then errors:=array_append(errors,'El código del proveedor debe tener hasta dieciocho caracteres compatibles con SAT.');end if;
 return jsonb_build_object('slot',slot,'bankId',v_bank_id,'bank',bank_name,'bankCode',code,'accountNumber',account_no,'accountType',account_type,'currencyId',account_currency,
 'idType',id_type,'taxId',tax_id,'supplier',coalesce(nullif(s.payment_beneficiary_name,''),s.company_name),'beneficiaryCode',beneficiary_code,
 'bankValid',not exists(select 1 from unnest(errors)e where e~*'(banco|moneda|tipo de cuenta|número de cuenta)'),
 'taxIdValid',not exists(select 1 from unnest(errors)e where e~*'(cédula|ruc|pasaporte|identificaci)'),
 'errors',to_jsonb(errors),'valid',cardinality(errors)=0);
end$$;

-- Keep all original Costa Rica behavior and all public capability/session guards.
do $$declare fn text;definition text;signature text;begin
 foreach fn in array array['payment_batch_options','payment_batch_candidates','payment_batch_prepare','payment_batch_detail','fingerprint'] loop
  signature:=case when fn='payment_batch_options' then '' when fn in('payment_batch_candidates','payment_batch_prepare') then 'jsonb' else 'bigint' end;
  definition:=pg_get_functiondef(('payment_batch_private.'||fn||'('||signature||')')::regprocedure);
  execute replace(definition,'FUNCTION payment_batch_private.'||fn||'(','FUNCTION payment_batch_private.'||fn||'_legacy_cr(');
  execute 'revoke all on function payment_batch_private.'||fn||'_legacy_cr('||signature||') from public,anon,authenticated,service_role';
 end loop;
end$$;

create or replace function payment_batch_private.payment_batch_options() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb:=payment_batch_private.payment_batch_options_legacy_cr();accounts jsonb;formats jsonb;
begin
 select coalesce(jsonb_agg(a||jsonb_build_object('bolivariano',payment_batch_private.bolivariano_payer((a->>'id')::bigint),'bankSettings',payment_batch_private.bolivariano_settings_dto((a->>'id')::bigint))),'[]') into accounts from jsonb_array_elements(result->'accounts')a;
 select coalesce(jsonb_agg(f||jsonb_build_object('requiresBankSettings',f->>'code'='BOLIVARIANO_EC_SAT_VIGENTE')),'[]') into formats from jsonb_array_elements(result->'formats')f;
 return result||jsonb_build_object('accounts',accounts,'formats',formats);
end$$;

create or replace function payment_batch_private.payment_batch_candidates(p jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;row jsonb;main jsonb;secondary jsonb;settings jsonb;errors jsonb;shared_errors jsonb;v_account_id bigint:=nullif(p->>'bankAccountId','')::bigint;v_currency_id bigint;
begin
 result:=payment_batch_private.payment_batch_candidates_legacy_cr(p);
 if not payment_batch_private.bolivariano_payer(v_account_id) then return result;end if;
 select a.currency_id into v_currency_id from public.bank_account a where a.bank_account_id=v_account_id and a.subsidiary_id=asset_posting_private.identity();
 settings:=payment_batch_private.bolivariano_settings_dto(v_account_id);
 result:=(select coalesce(jsonb_agg(value),'[]') from jsonb_array_elements(result));
 declare output jsonb:='[]';begin
 for row in select value from jsonb_array_elements(result) loop
  main:=payment_batch_private.bolivariano_destination((row->>'supplierId')::bigint,'primary',v_currency_id,settings->>'rucType');
  secondary:=payment_batch_private.bolivariano_destination((row->>'supplierId')::bigint,'secondary',v_currency_id,settings->>'rucType');
  select coalesce(jsonb_agg(e),'[]') into shared_errors from jsonb_array_elements_text(row->'errors')e where e!~*'(iban|identificaci)';
  if coalesce(settings->>'extendedCodesConfirmed','false')<>'true' then shared_errors:=shared_errors||jsonb_build_array('Configure los datos SAT y confirme la activación de AMPINSTFIN.');end if;
  if not exists(select 1 from public.currencies where currencies.currency_id=v_currency_id and currency_code='USD') then shared_errors:=shared_errors||jsonb_build_array('La cuenta pagadora del formato SAT debe estar en USD.');end if;
  if (row->>'amount')::numeric<=0 or (row->>'amount')::numeric<>round((row->>'amount')::numeric,2) or (row->>'amount')::numeric>9999999999999.99 then shared_errors:=shared_errors||jsonb_build_array('El importe requiere hasta trece enteros y dos decimales, sin redondear.');end if;
  errors:=shared_errors||(main->'errors');
  output:=output||jsonb_build_array(row||jsonb_build_object('bankAccounts',jsonb_build_array(main,secondary),'selectedAccountSlot','primary','sharedErrors',shared_errors,
   'iban',main->>'accountNumber','accountLabel','Cuenta destino','ibanValid',(main->>'bankValid')::boolean,'taxIdValid',(main->>'taxIdValid')::boolean,'valid',jsonb_array_length(errors)=0,'errors',errors));
 end loop;return output;end;
end$$;

create or replace function payment_batch_private.payment_batch_detail(p_batch_id bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb:=payment_batch_private.payment_batch_detail_legacy_cr(p_batch_id);items jsonb;
begin
 if result#>>'{header,formatCode}'<>'BOLIVARIANO_EC_SAT_VIGENTE' then return result;end if;
 select coalesce(jsonb_agg(item||jsonb_build_object('destination',d.destination) order by (item->>'lineNumber')::integer),'[]') into items
 from jsonb_array_elements(result->'items')item left join payment_batch_private.bolivariano_destinations d on d.batch_item_id=(item->>'id')::bigint;
 return result||jsonb_build_object('items',items);
end$$;

create or replace function payment_batch_private.fingerprint(id bigint) returns text
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare original text:=payment_batch_private.fingerprint_legacy_cr(id);destinations jsonb;
begin
 if not exists(select 1 from public.payment_batches b where b.batch_id=id and b.format_code_snapshot='BOLIVARIANO_EC_SAT_VIGENTE') then return original;end if;
 select jsonb_agg(jsonb_build_object('itemId',i.batch_item_id,'destination',d.destination) order by i.line_number) into destinations
 from public.payment_batch_items i left join payment_batch_private.bolivariano_destinations d using(batch_item_id) where i.batch_id=id;
 return encode(sha256(convert_to(original||destinations::text,'UTF8')),'hex');
end$$;

create or replace function payment_batch_private.payment_batch_prepare(p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=public.pr_access();a public.bank_account%rowtype;f public.bank_payment_formats%rowtype;b public.payment_batches%rowtype;h public.solicitudes_pago%rowtype;
 ids bigint[];request_id bigint;n integer:=0;net numeric;gross numeric:=0;total numeric:=0;settings jsonb;destination jsonb;slot text;item_id bigint;batch_no text;structure jsonb;
begin
 select * into f from public.bank_payment_formats where format_id=(p->>'formatId')::bigint;
 if f.format_code is distinct from 'BOLIVARIANO_EC_SAT_VIGENTE' then return payment_batch_private.payment_batch_prepare_legacy_cr(p);end if;
 if not public.payment_batch_has_permission('TREASURY_PAYMENT_BATCH_MANAGE') then raise exception using errcode='42501',message='No tiene permiso para generar lotes.';end if;
 if jsonb_typeof(p->'requestIds') is distinct from 'array' or jsonb_array_length(p->'requestIds') not between 1 and 500 then raise exception using errcode='22023',message='Seleccione de una a quinientas solicitudes.';end if;
 select array_agg(distinct value::text::bigint order by value::text::bigint) into ids from jsonb_array_elements(p->'requestIds');
 if cardinality(ids)<>jsonb_array_length(p->'requestIds') then raise exception using errcode='22023',message='La selección contiene solicitudes repetidas.';end if;
 if p ? 'destinations' and jsonb_typeof(p->'destinations') is distinct from 'object' then raise exception using errcode='22023',message='Revise las cuentas seleccionadas.';end if;
 if exists(select 1 from jsonb_object_keys(coalesce(p->'destinations','{}'))k where k!~'^[0-9]+$' or not(k::numeric=any(ids))) then raise exception using errcode='22023',message='Hay cuentas de solicitudes fuera de la selección.';end if;
 select * into a from public.bank_account where bank_account_id=(p->>'bankAccountId')::bigint and subsidiary_id=sid and not coalesce(is_credit_card,false) for update;
 if a.bank_account_id is null or not payment_batch_private.bolivariano_payer(a.bank_account_id) or a.account_number!~'^[0-9]{10}$'
 or not exists(select 1 from public.subsidiaries where subsidiary_id=sid and country_id=a.country_id)
 or not exists(select 1 from public.currencies where currency_id=a.currency_id and currency_code='USD') or f.country_id<>a.country_id or f.bank_id is distinct from a.bank_id or f.currency_id is distinct from a.currency_id or not f.is_active
 or f.structure_definition->>'strategy'<>'BOLIVARIANO_EC_SAT_VIGENTE' then raise exception using errcode='22023',message='Seleccione una cuenta Bolivariano de Ecuador en USD y su formato SAT compatible.';end if;
 settings:=payment_batch_private.bolivariano_settings_dto(a.bank_account_id);
 if coalesce(settings->>'extendedCodesConfirmed','false')<>'true' then raise exception using errcode='22023',message='Configure los datos SAT y confirme AMPINSTFIN.';end if;
 if not isfinite((p->>'executionDate')::date) or not asset_posting_private.finite((p->>'rate')::numeric) or (p->>'rate')::numeric<=0 then raise exception using errcode='22023',message='Revise fecha y tipo de cambio.';end if;
 if a.currency_id=(select currency_id from public.subsidiaries where subsidiary_id=sid) and(p->>'rate')::numeric<>1 then raise exception using errcode='22023',message='La moneda funcional requiere tipo de cambio uno.';end if;
 structure:=f.structure_definition||jsonb_build_object('bankSettings',settings,'generatedOn',(clock_timestamp() at time zone 'America/Guayaquil')::date);
 batch_no:='PAY-BATCH-'||to_char((p->>'executionDate')::date,'YYYY')||'-'||lpad(nextval('public.payment_batch_number_seq')::text,6,'0');
 insert into public.payment_batches(subsidiary_id,bank_account_id,payment_format_id,format_code_snapshot,format_name_snapshot,file_extension_snapshot,encoding_snapshot,format_verified_snapshot,format_source_reference_snapshot,format_structure_snapshot,response_definition_snapshot,batch_number,execution_date,currency_id,exchange_rate,created_by)
 values(sid,a.bank_account_id,f.format_id,f.format_code,f.format_name,f.file_extension,f.encoding,f.is_bank_verified,f.source_reference,structure,f.response_definition,batch_no,(p->>'executionDate')::date,a.currency_id,(p->>'rate')::numeric,public.app_user_id()) returning * into b;
 perform set_config('nexo.payment_batch_id',b.batch_id::text,true);
 foreach request_id in array ids loop
  select * into h from public.solicitudes_pago where id=request_id and id_subsidiaria=sid for update;
  if h.id is null or h.tipo_solicitud<>'CXP' or h.estado<>'APROBADO' or h.batch_processing_status<>'UNASSIGNED' or h.payment_batch_id is not null or h.id_moneda<>a.currency_id then raise exception using errcode='55000',message='Una solicitud ya no está disponible para el lote.';end if;
  perform public.pr_validate(h.id);
  if exists(select 1 from public.solicitudes_pago_lineas own_line join public.solicitudes_pago_lineas other_line on other_line.id_factura_proveedor=own_line.id_factura_proveedor and other_line.id_solicitud<>h.id
   join public.solicitudes_pago other_request on other_request.id=other_line.id_solicitud where own_line.id_solicitud=h.id and other_request.estado in('BORRADOR','PENDIENTE_APROBACION','APROBADO')) then raise exception using errcode='55000',message='Una factura está reservada por otra solicitud activa.';end if;
  slot:=coalesce(p#>>array['destinations',h.id::text],'primary');
  destination:=payment_batch_private.bolivariano_destination(h.id_proveedor,slot,a.currency_id,settings->>'rucType')||jsonb_build_object('concept',coalesce(nullif(btrim(h.concepto),''),h.numero));
  if (destination->>'valid') is distinct from 'true' then raise exception using errcode='22023',message='Revise los datos bancarios e identificación del proveedor: '||(destination->'errors')::text;end if;
  net:=payment_batch_private.payment_request_transfer_amount(h.id);
  if net<=0 or net<>round(net,2) or net>9999999999999.99 then raise exception using errcode='22023',message='El importe requiere hasta trece enteros y dos decimales, sin redondear.';end if;
  n:=n+1;gross:=gross+h.total;total:=total+net;
  insert into public.payment_batch_items(batch_id,payment_request_id,supplier_id,currency_id,application_amount,amount,line_number,line_reference,request_number_snapshot,vendor_name_snapshot,vendor_tax_id_snapshot,vendor_id_type_snapshot,vendor_iban)
  values(b.batch_id,h.id,h.id_proveedor,h.id_moneda,h.total,net,n,'PB'||b.batch_id::text||'-'||lpad(n::text,5,'0'),h.numero,destination->>'supplier',destination->>'taxId',destination->>'idType',destination->>'accountNumber') returning batch_item_id into item_id;
  if item_id>999999999999999 or b.batch_id>999999999999999 then raise exception using errcode='22023',message='La referencia supera el largo admitido por SAT.';end if;
  insert into payment_batch_private.bolivariano_destinations values(item_id,destination);
  update public.solicitudes_pago set payment_batch_id=b.batch_id,batch_processing_status='LOCKED_IN_BATCH',vendor_iban=destination->>'accountNumber',version=version+1,updated_at=now() where id=h.id;
  insert into public.solicitudes_pago_eventos(id_solicitud,usuario,accion,nota) values(h.id,public.app_user_id(),'BLOQUEADO_EN_LOTE',batch_no);
 end loop;
 if gross>a.balance then raise exception using errcode='55000',message='El saldo bancario no cubre la aplicación bruta del lote.';end if;
 update public.payment_batches set application_total=gross,total_amount=total,item_count=n where batch_id=b.batch_id;
 perform set_config('nexo.payment_batch_id','',true);
 return payment_batch_private.payment_batch_detail(b.batch_id);
end$$;

insert into public.bank_payment_formats(country_id,bank_id,format_code,format_name,file_extension,currency_id,encoding,structure_definition,response_definition,is_bank_verified,source_reference)
select c.country_id,b.bank_id,'BOLIVARIANO_EC_SAT_VIGENTE','Banco Bolivariano · SAT Orden de pago vigente','.biz',cu.currency_id,'ISO-8859-1',
 '{"strategy":"BOLIVARIANO_EC_SAT_VIGENTE","recordDelimiter":"CRLF","recordLength":468,"amountDecimals":2}'::jsonb,
 '{"strategy":"BOLIVARIANO_EC_SAT_VIGENTE","supported":false}'::jsonb,false,
 'Manual recibido: ECUADOR BANCO BOLIVARIANO.pdf, tabla 4, págs. 14-16; requiere AMPINSTFIN. Validación del archivo en SAT pendiente.'
from public.countries c join public.banks b using(country_id) join payment_batch_private.bolivariano_bank_codes code using(bank_id)
cross join public.currencies cu where c.country_code_iso2='EC' and code.sat_code='34' and cu.currency_code='USD';

-- Keep the one-use FILE capability, owner, status and integrity checks. The
-- server-only finalizer also checks the bank-specific filename against the seal.
create or replace function public.payment_batch_finalize(p jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare claims text;id bigint:=(p->>'batchId')::bigint;b public.payment_batches%rowtype;result jsonb;expected_name text;
begin
 claims:=payment_batch_private.restore_actor(p,'FILE');b:=payment_batch_private.header(id,'manage');
 expected_name:=case when b.format_code_snapshot='BOLIVARIANO_EC_SAT_VIGENTE' then
  (b.format_structure_snapshot#>>'{bankSettings,filePrefix}')||replace(b.format_structure_snapshot->>'generatedOn','-','')||lpad(b.batch_id::text,greatest(4,length(b.batch_id::text)),'0')||'.BIZ'
  else b.batch_number||b.file_extension_snapshot end;
 if b.created_by<>public.app_user_id() or b.status<>'DRAFT' or p->>'fileName' is distinct from expected_name then raise exception using errcode='55000',message='Generacion protegida por propietario o estado.';end if;
 perform payment_batch_private.integrity(id);result:=payment_batch_private.payment_batch_finalize(p);perform payment_batch_private.integrity(id,true);
 perform set_config('request.jwt.claims',claims,true);return result;
end$$;

revoke all on function public.payment_batch_save_bank_settings(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.payment_batch_save_bank_settings(jsonb) to authenticated;
revoke all on function payment_batch_private.bolivariano_payer(bigint),payment_batch_private.bolivariano_settings_dto(bigint),payment_batch_private.ec_cedula_valid(text),payment_batch_private.bolivariano_destination(bigint,text,bigint,text),
 payment_batch_private.payment_batch_options(),payment_batch_private.payment_batch_candidates(jsonb),payment_batch_private.payment_batch_detail(bigint),payment_batch_private.fingerprint(bigint),payment_batch_private.payment_batch_prepare(jsonb) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
