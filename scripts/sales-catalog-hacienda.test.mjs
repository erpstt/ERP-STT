import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { expect } from '@playwright/test';
import { workspaceShellLayoutFixture } from './lib/workspace-shell-layout-fixture.mjs';

test('the fiscal batch returns only visible documents of the active Costa Rica company', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create schema gentia_fe_cr;
    create schema sales_invoice_private;
    create schema sales_note_private;
    create table gentia_fe_cr.documents (
      subsidiary_id bigint, source_kind text, source_id bigint, document_type text,
      provider_id text, consecutivo text, state text, hacienda_status text
    );
    insert into gentia_fe_cr.documents values
      (1,'credit',42,'03','doc-1','00100001030000000001','accepted','aceptado'),
      (3,'credit',42,'03','doc-3','00100001030000000003','accepted','aceptado'),
      (1,'credit',44,'03','doc-4','00100001030000000004','accepted','aceptado'),
      (1,'debit',42,'02',null,'00100001020000000001','sending',null),
      (1,'sale',42,'09','doc-9','00100001090000000001','sent',null);
    create function gentia_fe_cr.company() returns bigint language plpgsql as $$
    begin
      if current_setting('test.company')='2' then raise insufficient_privilege; end if;
      return current_setting('test.company')::bigint;
    end $$;
    create function gentia_fe_cr.source_permission(kind text, action text) returns void language plpgsql as $$
    begin
      if kind=current_setting('test.denied_kind') then raise insufficient_privilege; end if;
    end $$;
    create function sales_note_private.visible(text,bigint) returns boolean language sql as $$select $2<>44$$;
    create function sales_invoice_private.visible(bigint) returns boolean language sql as $$select true$$;
    create function public.gentia_fe_cr_context(p_action text,p_kind text,p_id bigint,p_data jsonb)
    returns jsonb language plpgsql as $$
    declare sid bigint:=gentia_fe_cr.company();
    begin
      perform gentia_fe_cr.source_permission(p_kind,'view');
      if p_action='list' then return '[]'::jsonb; end if;
      raise invalid_parameter_value;
    end $$;
    set test.company='1';
    set test.denied_kind='';
  `);
  await db.exec(await readFile(new URL(
    '../supabase/migrations/20261208172104_sales_catalog_hacienda_status.sql',import.meta.url
  ),'utf8'));

  const status=async kind=>(await db.query(
    "select gentia_fe_cr_context('catalog-status',$1,null,null) as data",[kind]
  )).rows[0].data;
  assert.deepEqual(await status('credit'),{companyId:1,documents:[
    {sourceId:'42',consecutivo:'00100001030000000001',state:'accepted',haciendaStatus:'aceptado'}
  ]});
  assert.equal((await status('debit')).documents[0].consecutivo,null);
  assert.equal((await status('sale')).documents[0].consecutivo,'00100001090000000001');

  await db.exec("set test.denied_kind='credit'");
  await assert.rejects(()=>status('credit'),{code:'42501'});
  await db.exec("set test.company='2'");
  await assert.rejects(()=>status('sale'),{code:'42501'});
});

test('Costa Rica sales lists show searchable fiscal numbers and Hacienda status', {timeout:60000}, async t=>{
  const {page,openInvoices}=await workspaceShellLayoutFixture(t,{electronicCompanyId:1});
  const fiscalNumber='00100001030000000001';
  const rows={
    invoices:[
      {invoice_id:42,invoice_number:'FAC-00000001-CRI-GBS',invoice_date:'2026-12-07',customer_id:1,subsidiary_id:1,total_amount:1130},
      {invoice_id:43,invoice_number:'FAC-00000002-CRI-GBS',invoice_date:'2026-12-08',customer_id:1,subsidiary_id:1,total_amount:1130}
    ],
    'credit-notes':[{cn_id:42,cn_number:'NC_VEN-00000001-CRI-GBS',transaction_id:30,invoice_id:42,customer_id:1,amount:1130}],
    'debit-notes':[{dn_id:42,dn_number:'ND_VEN-00000001-CRI-GBS',transaction_id:31,invoice_id:42,customer_id:1,amount:1130}]
  };
  const kinds=[];
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const catalog=path.match(/^\/api\/sales\/([^/]+)$/)?.[1];
    if(catalog&&Object.hasOwn(rows,catalog))return route.fulfill({json:rows[catalog]});
    if(path.startsWith('/api/sales/note-catalog-options/'))return route.fulfill({json:{
      'entities/customers':[{customer_id:1,company_name:'Cliente de prueba'}],
      'sales/invoices':rows.invoices
    }});
    if(path==='/api/electronic-invoicing/catalog-status'){
      const {kind}=route.request().postDataJSON();
      kinds.push(kind);
      const numbers={sale:'00100001010000000001',credit:fiscalNumber,debit:'00100001020000000001'};
      const state=kind==='debit'?'rejected':'accepted';
      return route.fulfill({json:{companyId:1,documents:[{sourceId:'42',consecutivo:numbers[kind],state}]}});
    }
    return route.fallback();
  });
  const table=page.locator('#catalogRecords');
  const electronicInvoicing=page.getByRole('link',{name:'Facturación electrónica',exact:true});
  await openInvoices();
  await expect(electronicInvoicing).toHaveAttribute('href','/electronic-invoicing.html?type=01');
  await expect(table.getByRole('button',{name:/Ordenar Consecutivo fiscal/})).toBeVisible();
  await expect(table.getByText('00100001010000000001',{exact:true})).toBeVisible();
  await expect(table.getByText('Sin emitir',{exact:true})).toBeVisible();
  await expect(table.getByText('SANDBOX',{exact:true})).toBeVisible();

  const openNote=section=>page.evaluate(section=>{
    const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    vm.navigateChild('Ventas',section);
  },section);
  await openNote('Notas de crédito');
  await expect(electronicInvoicing).toHaveAttribute('href','/electronic-invoicing.html?type=03');
  await expect(table.locator('th.field-transaction_id')).toHaveCount(0);
  await expect(table.getByText('NC_VEN-00000001-CRI-GBS',{exact:true})).toHaveCount(1);
  await expect(table.getByText(fiscalNumber,{exact:true})).toBeVisible();
  await expect(table.getByText('Aceptado por Hacienda',{exact:true})).toBeVisible();
  await page.getByPlaceholder('Buscar en el catálogo').fill(fiscalNumber);
  await expect(page.locator('.record-count')).toHaveText('1 registro');

  await openNote('Notas de débito');
  await expect(electronicInvoicing).toHaveAttribute('href','/electronic-invoicing.html?type=02');
  await expect(table.locator('th.field-transaction_id')).toHaveCount(0);
  await expect(table.getByText('00100001020000000001',{exact:true})).toBeVisible();
  await expect(table.getByText('Rechazado por Hacienda',{exact:true})).toBeVisible();
  assert.deepEqual(kinds,['sale','credit','debit']);

  await page.evaluate(()=>{
    const vm=document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return vm.applyActiveCompanyContext({...vm.activeCompany,subsidiaryId:2});
  });
  await expect(table.getByText('ND_VEN-00000001-CRI-GBS',{exact:true})).toBeVisible();
  await expect(table.locator('th.field-fiscal_number')).toHaveCount(0);
  await expect(table.locator('th.field-hacienda_label')).toHaveCount(0);
  await expect(electronicInvoicing).toHaveCount(0);
  assert.deepEqual(kinds,['sale','credit','debit']);
});
