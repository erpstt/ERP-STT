-- Administrator-only deletion of standalone invoices in an open period.
-- Existing immutable row audit records remain in place.
create function supplier_invoice_private.assert_delete_dependencies(target regclass,target_id bigint,owned regclass[])returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare fk record;used boolean;
begin
 for fk in select c.conrelid,n.nspname,t.relname,a.attname,cardinality(c.conkey) as width from pg_constraint c
 join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace
 join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
 where c.contype='f' and c.confrelid=target loop
  if fk.conrelid=any(owned)then continue;end if;
  if fk.width<>1 then raise exception using errcode='55000',message='La factura tiene dependencias que impiden su eliminación.';end if;
  execute format('select exists(select 1 from %I.%I where %I=$1)',fk.nspname,fk.relname,fk.attname)into used using target_id;
  if used then raise exception using errcode='55000',message='La factura tiene dependencias que impiden su eliminación.';end if;
 end loop;
end$$;

create function public.admin_supplier_invoice_delete(p_id bigint,p_revision text default null,p_confirm boolean default false)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint;i public.supplier_invoice;revision text;l record;
begin
 if not public.app_is_admin()then raise exception using errcode='42501',message='Solo el rol Administrador puede eliminar facturas de proveedores.';end if;
 sid:=asset_posting_private.identity();
 if p_id is null or p_id<=0 then raise exception using errcode='22023',message='Seleccione una factura válida.';end if;
 perform pg_advisory_xact_lock(hashtextextended('budget:'||sid,0));
 perform supplier_invoice_private.editable(p_id);
 select * into strict i from public.supplier_invoice where invoice_id=p_id and subsidiary_id=sid;
 -- Reject all external references, including foreign keys with cascading deletion.
 perform supplier_invoice_private.assert_delete_dependencies('public.supplier_invoice',p_id,array['public.supplier_invoice_line'::regclass,'public.supplier_invoice_withholding'::regclass]);
 perform supplier_invoice_private.assert_delete_dependencies('public.journal',i.journal_id,array['public.supplier_invoice'::regclass,'public.journal_line'::regclass]);
 perform supplier_invoice_private.assert_delete_dependencies('public.transaction',i.transaction_id,array['public.supplier_invoice'::regclass,'public.journal'::regclass,'public.gl_impact'::regclass,'public.transaction_line'::regclass]);
 if(select count(*)from public.supplier_invoice where journal_id=i.journal_id or transaction_id=i.transaction_id)<>1
 or(select count(*)from public.journal where transaction_id=i.transaction_id)<>1 then raise exception using errcode='55000',message='El asiento o la transacción están compartidos con otros documentos.';end if;
 for l in select journal_line_id from public.journal_line where journal_id=i.journal_id for update loop
  perform supplier_invoice_private.assert_delete_dependencies('public.journal_line',l.journal_line_id,'{}'::regclass[]);
 end loop;
 if exists(select 1 from public.transaction_line where transaction_id=i.transaction_id)then raise exception using errcode='55000',message='El origen contable de la factura requiere revisión.';end if;
 for l in select line_id from public.supplier_invoice_line where invoice_id=p_id for update loop
  perform supplier_invoice_private.assert_delete_dependencies('public.supplier_invoice_line',l.line_id,'{}'::regclass[]);
 end loop;
 for l in select invoice_withholding_id from public.supplier_invoice_withholding where invoice_id=p_id for update loop
  perform supplier_invoice_private.assert_delete_dependencies('public.supplier_invoice_withholding',l.invoice_withholding_id,'{}'::regclass[]);
 end loop;
 revision:=md5(jsonb_build_object('invoice',to_jsonb(i),
 'lines',(select jsonb_agg(to_jsonb(x)order by line_id)from public.supplier_invoice_line x where invoice_id=p_id),
 'withholdings',(select jsonb_agg(to_jsonb(x)order by invoice_withholding_id)from public.supplier_invoice_withholding x where invoice_id=p_id),
 'journal',(select to_jsonb(x)from public.journal x where journal_id=i.journal_id),
 'journalLines',(select jsonb_agg(to_jsonb(x)order by journal_line_id)from public.journal_line x where journal_id=i.journal_id))::text);
 if not coalesce(p_confirm,false)then return jsonb_build_object('revision',revision,'invoiceNumber',i.invoice_number);end if;
 if p_revision is distinct from revision then raise exception using errcode='55000',message='La factura cambió. Abra nuevamente la confirmación de eliminación.';end if;
 delete from public.journal_line where journal_id=i.journal_id;
 delete from public.gl_impact where transaction_id=i.transaction_id;
 delete from public.supplier_invoice_withholding where invoice_id=p_id;
 delete from public.supplier_invoice_line where invoice_id=p_id;
 delete from public.supplier_invoice where invoice_id=p_id;
 delete from public.journal where journal_id=i.journal_id;
 delete from public.transaction_line where transaction_id=i.transaction_id;
 delete from public."transaction" where transaction_id=i.transaction_id;
 return jsonb_build_object('success',true,'invoiceId',p_id);
end$$;
revoke all on function supplier_invoice_private.assert_delete_dependencies(regclass,bigint,regclass[]),public.admin_supplier_invoice_delete(bigint,text,boolean)from public,anon,authenticated,service_role;
grant execute on function public.admin_supplier_invoice_delete(bigint,text,boolean)to authenticated;
notify pgrst,'reload schema';
