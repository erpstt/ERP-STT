import{readFile}from'node:fs/promises';import{setupSalesInvoiceSecurity}from'./setup-sales-invoice-security.mjs';
export const exemptionMigration='20261218145050_cr_sales_invoice_exemptions.sql';
export async function setupSalesExemptions(db){await setupSalesInvoiceSecurity(db);await db.exec(`
 create schema gentia_fe_cr;create table gentia_fe_cr.profiles(subsidiary_id bigint,kind text,entity_id bigint,data jsonb,primary key(subsidiary_id,kind,entity_id));
 create table gentia_fe_cr.documents(subsidiary_id bigint,source_kind text,source_id bigint,state text);
 alter table invoice add column voided_at timestamptz;alter table customer_payment add column journal_id bigint,add column transaction_id bigint;
 alter table gl_impact add column if not exists original_currency_id bigint;
 update countries set name='Costa Rica',country_code_iso2='CR'where country_id=1;
 update tax_types set applies_to='Ambos'where tax_type_id=1;
 create function gentia_fe_cr.tax_equivalence(id bigint,saved jsonb)returns jsonb language sql stable as $$select case when id=1 then jsonb_build_object('codigo','01','codigoTarifa','08')else saved end$$;
 create table sales_note_line(line_id bigint,product_id bigint,quantity numeric,unit_price numeric,amount numeric,tax_code_id bigint,tax_rate numeric,tax_amount numeric,note text,note_id bigint);
 create table if not exists supplier_invoice_line(line_id bigint,quantity numeric,unit_price numeric,amount numeric,tax_code_id bigint,tax_rate numeric,tax_amount numeric,note text,invoice_id bigint);
 alter table supplier_invoice_line add column if not exists quantity numeric,add column if not exists unit_price numeric,add column if not exists amount numeric,add column if not exists tax_code_id bigint,add column if not exists tax_rate numeric,add column if not exists tax_amount numeric,add column if not exists note text;
 create function gentia_fe_cr_context(p_action text,p_kind text default null,p_id bigint default null,p_data jsonb default null)returns jsonb language plpgsql security definer as $$declare sid bigint:=active_subsidiary_id();result jsonb;begin
  perform sales_invoice_private.access('view');if not sales_invoice_private.visible(p_id)then raise exception using errcode='42501',message='Foreign invoice';end if;
  select coalesce(jsonb_agg(jsonb_build_object('impuestoERP',l.tax_amount,'producto',fp.data,'tarifa',l.tax_rate)),'[]')into result from(
  select line_id,product_id,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.sales_invoice_line where p_kind='sale'and invoice_id=p_id
  union all select line_id,product_id,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.sales_note_line where p_kind='credit'and note_id=p_id
  union all select line_id,null,quantity,unit_price,amount,tax_code_id,tax_rate,tax_amount,note from public.supplier_invoice_line where p_kind='purchase'and invoice_id=p_id
  )l left join gentia_fe_cr.profiles fp on fp.subsidiary_id=sid and fp.kind='product'and fp.entity_id=l.product_id;return result;end$$;
 insert into gentia_fe_cr.profiles values(1,'product',1,'{"codigoCabys":"8314300000000","unidadMedida":"Sp"}'),(1,'customer',900,'{"exoneraciones":[{"tipoDocumento":"03","numeroDocumento":"SYNTHETIC-EXEMPTION","fechaEmision":"2020-01-01T00:00:00-06:00","vigenciaDesde":"2020-01-01","vigenciaHasta":"2035-12-31","nombreInstitucion":"01","articulo":8,"inciso":2,"tarifaExonerada":13,"aplicaTodos":true}]}');
 `);await db.exec(await readFile('scripts/fixtures/sales-exemption-original-gl.sql','utf8'));await db.exec(await readFile('supabase/migrations/'+exemptionMigration,'utf8'));}
