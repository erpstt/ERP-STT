import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('finalized sources exclude tracked emissions within the requested document family',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gentia_fe_cr;
    create table gentia_fe_cr.sources(kind text,id bigint,number text,date date,subsidiary_id bigint,transaction_id bigint,eligible boolean);
    create table gentia_fe_cr.documents(subsidiary_id bigint,source_kind text,source_id bigint,document_type text,payload jsonb,
      consecutivo text,state text,hacienda_status text);
    create table public."transaction"(transaction_id bigint,subsidiary_id bigint,status_id bigint);
    create table public.status(status_id bigint,code text);
    insert into public.status values(1,'APROBADO'),(2,'BORRADOR');
    insert into gentia_fe_cr.sources
      select 'sale',i,'FAC-'||i,date '2026-12-08',1,i,true from generate_series(1,103) i;
    insert into gentia_fe_cr.sources values
      ('purchase',500,'FC-5','2026-12-08',1,500,true),
      ('purchase',501,'FC-6','2026-12-08',1,501,true),
      ('credit',600,'NC-6','2026-12-08',1,600,true),
      ('credit',601,'NC-7','2026-12-08',1,601,true),
      ('sale',104,'FAC-DRAFT','2026-12-08',1,104,true);
    insert into public."transaction"
      select transaction_id,subsidiary_id,case when id=104 then 2 else 1 end from gentia_fe_cr.sources;
    insert into gentia_fe_cr.documents
      select 1,'sale',i,case when i=102 then '04' else '01' end,'{}',null,
        case when i=101 then 'sending' when i=102 then 'rejected' else 'accepted' end,null
      from generate_series(2,102) i;
    insert into gentia_fe_cr.documents values
      (2,'sale',103,'01','{}',null,'accepted',null),
      (1,'purchase',500,'05','{}',null,'accepted',null),
      (1,'purchase',501,'08','{}',null,'accepted',null),
      (1,'credit',600,'03','{}',null,'accepted',null);
    create function public.gentia_fe_cr_context(p_action text,p_kind text,p_id bigint,p_data jsonb)
    returns jsonb language plpgsql as $$
    declare sid bigint:=1; source gentia_fe_cr.sources;
    begin
      if p_action='sources' then
        return (select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.id desc),'[]') from
        (select x.id,x.number,x.date from gentia_fe_cr.sources x join public."transaction" t on t.transaction_id=x.transaction_id and t.subsidiary_id=sid
        join public.status st using(status_id) where x.subsidiary_id=sid and x.kind=p_kind and x.eligible and st.code in('APROBADO','CONTABILIZADO')
        order by x.date desc,x.id desc limit 100) s);
      end if;
      select * into strict source from gentia_fe_cr.sources where subsidiary_id=sid and kind=p_kind and id=p_id;
      return jsonb_build_object('issuedCredit',case when p_kind='credit' then (
        select jsonb_build_object('state',d.state) from gentia_fe_cr.documents d
        where d.subsidiary_id=sid and d.source_kind=p_kind and d.source_id=source.id
      ) end);
    end $$;
  `);
  await db.exec(await readFile(new URL(
    '../supabase/migrations/20261208180602_filter_pending_electronic_sources.sql',import.meta.url
  ),'utf8'));
  const context=async(action,kind,id,type)=>(await db.query(
    'select gentia_fe_cr_context($1,$2,$3,$4) as data',[action,kind,id,type?{type}:null]
  )).rows[0].data;
  const pending=async(kind,type)=>(await context('sources',kind,null,type)).map(row=>row.id);

  assert.deepEqual(await pending('sale','01'),[103,1]);
  assert.deepEqual(await pending('sale','09'),[103,1]);
  assert.deepEqual(await pending('sale'),[103,1]);
  assert.deepEqual(await pending('purchase','08'),[500]);
  assert.deepEqual(await pending('purchase','06'),[501]);
  assert.deepEqual(await pending('credit','03'),[601]);
  assert.equal((await context('source','sale',2,'01')).issuedDocument.state,'accepted');
  assert.equal((await context('source','sale',102,'01')).issuedDocument.type,'04');
  assert.equal((await context('source','purchase',500,'08')).issuedDocument,null);
  assert.equal((await context('source','credit',600,'03')).issuedCredit.state,'accepted');
});
