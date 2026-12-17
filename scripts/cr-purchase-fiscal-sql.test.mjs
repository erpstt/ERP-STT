import assert from'node:assert/strict';import{test,before,after}from'node:test';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';
const db=new PGlite();after(()=>db.close());
before(async()=>{await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema gentia_fe_cr;
 create table suppliers(supplier_id bigint primary key,address text,phone text,payment_bank_id bigint,payment_iban text,payment_account_number text);
 create table supplier_invoice(invoice_id bigint primary key,subsidiary_id bigint,supplier_id bigint,payment_term_id bigint,invoice_date date,due_date date,memo text);
 create table invoice(invoice_id bigint,subsidiary_id bigint,payment_term_id bigint,invoice_date date,due_date date);
 create table payment_terms(term_id bigint,term_name text,days_due integer);
 create table currencies(currency_id bigint,currency_code text);create table subsidiaries(subsidiary_id bigint,currency_id bigint);
 create table gentia_fe_cr.profiles(subsidiary_id bigint,kind text,entity_id bigint,data jsonb);
 insert into suppliers values(1,'Synthetic address','+506 8888-8888',1,'CR-SYNTHETIC',null),(2,null,'not a phone',null,null,null);
 insert into supplier_invoice values(340,29,1,3,'2026-12-17','2027-01-01','Synthetic memo'),(341,30,1,3,'2026-12-17','2027-01-01','Foreign company'),(342,29,2,3,'2026-12-17',null,'Fallback term');
 insert into payment_terms values(3,'Neto 15',15);insert into currencies values(1,'CRC');insert into subsidiaries values(29,1),(30,1);
 create function gentia_fe_cr_context(p_action text,p_kind text default null,p_id bigint default null,p_data jsonb default null)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
 declare sid bigint:=coalesce(nullif(current_setting('fixture.sid',true),''),'29')::bigint;source record;
 begin
 if current_setting('fixture.denied',true)='true'then raise exception using errcode='42501',message='Denied';end if;
 select invoice_id id,subsidiary_id into source from supplier_invoice where invoice_id=p_id and subsidiary_id=sid;
 if not found then raise exception using errcode='42501',message='Foreign source';end if;
 return jsonb_build_object('id',source.id,'saleTerms',case when p_kind='sale' then (
   select jsonb_build_object('name',pt.term_name,'days',coalesce(i.due_date-i.invoice_date,pt.days_due))
   from public.invoice i left join public.payment_terms pt on pt.term_id=i.payment_term_id
   where i.invoice_id=source.id and i.subsidiary_id=sid
 )end,'functionalCurrency',(select c.currency_code from public.subsidiaries s join public.currencies c using(currency_id)where s.subsidiary_id=sid));end$$;
 `);await db.exec(await readFile('supabase/migrations/20261217201521_cr_purchase_fiscal_autofill.sql','utf8'));});
test('authorized purchase exposes actual due date terms and scoped supplier defaults',async()=>{const r=(await db.query("select gentia_fe_cr_context('source','purchase',340)r")).rows[0].r;assert.equal(r.saleTerms.days,15);assert.equal(r.saleTerms.name,'Neto 15');assert.equal(r.purchaseDefaults.paymentMethod,'04');assert.equal(r.purchaseDefaults.memo,'Synthetic memo');assert.deepEqual(r.purchaseDefaults.party.telefono,{codigoPais:'506',numTelefono:'88888888'});assert.equal(r.purchaseDefaults.party.ubicacion.otrasSenas,'Synthetic address');assert.equal(r.purchaseDefaults.hasFiscalName,false);const fallback=(await db.query("select gentia_fe_cr_context('source','purchase',342)r")).rows[0].r;assert.equal(fallback.saleTerms.days,15);assert.equal(fallback.purchaseDefaults.paymentMethod,null);assert.deepEqual(fallback.purchaseDefaults.party,{});});
test('cross-company and denied callers remain blocked and defaults helper is not public',async()=>{await assert.rejects(db.query("select gentia_fe_cr_context('source','purchase',341)"),e=>e.code==='42501');await db.exec("select set_config('fixture.denied','true',false)");await assert.rejects(db.query("select gentia_fe_cr_context('source','purchase',340)"),e=>e.code==='42501');await db.exec("select set_config('fixture.denied','false',false)");const r=(await db.query("select has_function_privilege('authenticated','gentia_fe_cr.purchase_defaults(bigint,bigint)','execute')auth,has_function_privilege('anon','gentia_fe_cr.purchase_defaults(bigint,bigint)','execute')anon")).rows[0];assert.deepEqual(r,{auth:false,anon:false});});
