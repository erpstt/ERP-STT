// Data-only capture of current function definitions; never execute this SQL.
export const assetDisposalRpcNames=['fixed_asset_disposal_accounting'];
export const allowedAssetDisposalMessages={
  "22023": [
    "Acción inválida.",
    "Código de impuesto inválido.",
    "Complete tipo y motivo de salida.",
    "Falta la clave de la operación.",
    "Indique fecha posterior o igual a la salida y motivo de reversión.",
    "Indique la referencia de la factura externa.",
    "La clave ya corresponde a otra operación.",
    "La cuenta de cobro o CxC debe ser una cuenta de activo.",
    "Las cuentas de salida deben corresponder a gasto, ingreso o deterioro acumulado según su uso.",
    "Monto de venta inválido.",
    "Seleccione impuesto o indique el motivo de exención.",
    "Tipo de operación inválido.",
    "Tipo inválido."
  ],
  "55000": [
    "Concilie el activo a moneda funcional antes de contabilizar su salida.",
    "Configure el tipo de cambio de la fecha de venta.",
    "Contabilice la depreciación al corte antes de generar la factura.",
    "Debe contabilizar la depreciación al corte antes de la salida.",
    "El activo tiene movimientos posteriores; revise su historial.",
    "El activo tiene otra salida o un mantenimiento pendiente.",
    "El activo tiene revaluaciones: concilie su costo contable antes de la salida.",
    "El activo ya está en BAJA.",
    "El asiento no generó movimientos en el libro mayor.",
    "El asiento tiene otra reversión; revise su historial.",
    "El deterioro debe estar contabilizado antes de la salida.",
    "El estado del activo cambió.",
    "El tipo de cambio de la factura no coincide con la venta del activo.",
    "Hay meses pendientes: contabilice la depreciación hasta el mes anterior a la operación.",
    "La depreciación del mes no corresponde al corte solicitado.",
    "La factura tiene cobros o notas. Resuelva sus aplicaciones antes de reversar la venta del activo.",
    "La factura ya está registrada: evite duplicar el ingreso y el impuesto.",
    "La fecha o apertura del activo impide la operación.",
    "La fecha requiere un período contable abierto.",
    "La operación cambió; vuelva a consultarla.",
    "La operación histórica no tiene asiento automático; revise su contabilidad antes de revertirla.",
    "Los saldos del activo no son válidos.",
    "No se generó la factura de venta."
  ]
};
export const assetDisposalDefinitionContract=[
  {
    "schema": "public",
    "name": "fixed_asset_disposal_accounting",
    "identity_arguments": "p_action text, p_payload jsonb",
    "source": "\ndeclare sid bigint;aid bigint;a public.asset;d public.asset_disposal;i public.invoice;r jsonb;v jsonb;p jsonb;\n invoice_payload jsonb;prepared jsonb;invoice_result jsonb;note_result jsonb;lines jsonb;pid bigint;ar bigint;prod public.products;\n invoice_key bigint;native_number text;previous text:=coalesce(current_setting('app.asset_sale_invoice_id',true),'');rate numeric;\nbegin\n if p_payload ?| array['sales_invoice_id','generated_invoice_id','invoice_journal_id'] then raise exception using errcode='42501',message='No puede sustituir el origen de la factura.';end if;\n if p_action='OPTIONS' then\n  r:=public.fixed_asset_disposal_before_invoice(p_action,p_payload);sid:=asset_posting_private.identity();\n  return r||jsonb_build_object(\n   'products',coalesce((select jsonb_agg(jsonb_build_object('id',x.product_id,'name',x.item_code||' · '||x.display_name) order by x.item_code) from public.products x where x.is_active and x.product_usage in('Venta','Ambas') and exists(select 1 from public.product_subsidiaries s where s.product_id=x.product_id and s.subsidiary_id=sid and s.is_active)),'[]'),\n   'paymentTerms',coalesce((select jsonb_agg(jsonb_build_object('id',term_id,'name',term_name) order by term_name) from public.payment_terms),'[]'),\n   'countries',coalesce((select jsonb_agg(jsonb_build_object('id',country_id,'name',coalesce(to_jsonb(x)->>'country_name',to_jsonb(x)->>'name',country_id::text))) from public.countries x),'[]'),\n   'countryId',(select country_id from public.subsidiaries where subsidiary_id=sid));\n end if;\n if p_action='REVERSE' then\n  sid:=asset_operation_private.access('DISPOSAL','delete');v:=asset_operation_private.record('DISPOSAL',(p_payload->>'id')::bigint);\n  select * into d from public.asset_disposal where disposal_id=(p_payload->>'id')::bigint;\n  if d.sales_invoice_id is null or d.reversed_at is not null then return public.fixed_asset_disposal_before_invoice(p_action,p_payload);end if;\n  select * into i from public.invoice where invoice_id=d.sales_invoice_id for update;\n  if exists(select 1 from public.customer_payment_application where invoice_id=i.invoice_id)\n   or exists(select 1 from public.credit_note where invoice_id=i.invoice_id)\n   or exists(select 1 from public.debit_note where invoice_id=i.invoice_id) then raise exception using errcode='55000',message='La factura tiene cobros o notas. Resuelva sus aplicaciones antes de reversar la venta del activo.';end if;\n  pid:=asset_posting_private.period((p_payload->>'date')::date);\n  select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,'unit_price',unit_price,'tax_code_id',tax_code_id,'tax_rate',tax_rate,'department_id',department_id,'cost_center_id',cost_center_id,'class_id',class_id,'related_company_id',related_company_id,'service_country_id',service_country_id,'service_month',service_month,'note',note) order by line_id)\n   into lines from public.sales_invoice_line where invoice_id=i.invoice_id;\n  -- The credit note settles the receivable in its original currency and historical rate.\n  note_result:=public.save_sales_note('CREDIT',jsonb_build_object('invoice_id',i.invoice_id,'note_date',p_payload->>'date','fiscal_period_id',pid,'currency_id',i.currency_id,'exchange_rate',i.exchange_rate,'memo','Reversión venta de activo: '||(p_payload->>'note'),'lines',lines),null);\n  r:=public.fixed_asset_disposal_before_invoice(p_action,p_payload);\n  update public.asset_disposal set reversal_credit_note_id=(note_result->>'noteId')::bigint where disposal_id=d.disposal_id;\n  insert into asset_operation_private.disposal_journal_links values((note_result->>'journalId')::bigint,d.asset_id,'SALE_CREDIT_NOTE');\n  return r||jsonb_build_object('creditNoteId',note_result->'noteId','invoiceId',i.invoice_id,'message','Venta reversada y nota de crédito generada; activo reactivado.');\n end if;\n if p_action not in('PREVIEW','POST') or p_payload->>'disposal_type' is distinct from 'VENTA' then\n  return public.fixed_asset_disposal_before_invoice(p_action,p_payload);\n end if;\n sid:=asset_operation_private.access('DISPOSAL',case when p_action='POST' then 'create' else 'view' end);\n perform public.security_assert_role_access('sales:invoices','create');\n aid:=(p_payload->>'asset_id')::bigint;a:=asset_master_private.asset(aid);\n if p_action='POST' then\n  select * into d from public.asset_disposal where request_id=nullif(p_payload->>'request_id','')::uuid;\n  if found then\n   if d.asset_id<>aid or d.accounting_snapshot->'invoiceRequest' is distinct from p_payload then raise exception using errcode='22023',message='La clave ya corresponde a otra operación.';end if;\n   return jsonb_build_object('id',d.disposal_id,'number',d.disposal_number,'journalId',d.journal_id,'invoiceId',d.sales_invoice_id,'invoiceNumber',d.invoice_reference,'message','Venta ya contabilizada.');\n  end if;\n end if;\n pid:=asset_posting_private.period((p_payload->>'date')::date);\n ar:=public.resolve_customer_receivable_account(sid,(p_payload->>'customer_id')::bigint);\n select * into prod from public.products where product_id=(p_payload->>'product_id')::bigint;\n p:=p_payload||jsonb_build_object('collection_account_id',ar,'invoice_reference','AF-PREVIA-'||coalesce(p_payload->>'request_id',aid::text));\n v:=public.fixed_asset_disposal_before_invoice('PREVIEW',p);rate:=(v->>'exchangeRate')::numeric;\n invoice_payload:=jsonb_build_object('invoice_number','','customer_id',p_payload->>'customer_id','invoice_date',p_payload->>'date',\n  'fiscal_period_id',pid,'currency_id',p_payload->>'currency_id','exchange_rate',rate,'payment_term_id',p_payload->>'payment_term_id','memo','Venta activo '||a.asset_number||' · '||(p_payload->>'note'),\n  'lines',jsonb_build_array(jsonb_build_object('product_id',p_payload->>'product_id','quantity',1,'unit_price',p_payload->>'sale_amount','tax_code_id',nullif(p_payload->>'tax_code_id',''),\n   'department_id',a.department_id,'cost_center_id',a.cost_center_id,'class_id',a.class_id,'service_country_id',p_payload->>'service_country_id','note','Venta de '||a.asset_number||' · '||a.asset_name)));\n prepared:=sales_invoice_private.prepare(invoice_payload,null);\n lines:=asset_operation_private.sale_exit_lines(v->'lines',prod.sales_account_id,(v->>'saleLocal')::numeric,a);\n if p_action='PREVIEW' then return v||jsonb_build_object('lines',lines,'invoicePreview',prepared,'message',case when(v->>'canPost')::boolean then 'Se generará una factura de venta y el asiento de salida del activo.' else v->>'message' end);end if;\n if not(v->>'canPost')::boolean then raise exception using errcode='55000',message='Contabilice la depreciación al corte antes de generar la factura.';end if;\n invoice_result:=public.save_sales_invoice(prepared,null);invoice_key:=(invoice_result->>'invoiceId')::bigint;\n select * into i from public.invoice where invoice_id=invoice_key and subsidiary_id=sid;\n if not found then raise exception using errcode='55000',message='No se generó la factura de venta.';end if;\n if round(i.exchange_rate,10)<>round(rate,10) then raise exception using errcode='55000',message='El tipo de cambio de la factura no coincide con la venta del activo.';end if;\n perform set_config('app.asset_sale_invoice_id',invoice_key::text,true);\n r:=public.fixed_asset_disposal_before_invoice('POST',p||jsonb_build_object('invoice_reference',i.invoice_number));\n perform set_config('app.asset_sale_invoice_id',previous,true);\n update public.asset_disposal set sales_invoice_id=invoice_key,accounting_snapshot=accounting_snapshot||jsonb_build_object('invoiceRequest',p_payload,'invoiceId',invoice_key,'lines',lines) where disposal_id=(r->>'id')::bigint;\n -- Protect the invoice journal with the same immutable accounting boundary.\n insert into asset_operation_private.disposal_journal_links values(i.journal_id,aid,'SALE_INVOICE');\n return r||jsonb_build_object('invoiceId',invoice_key,'invoiceNumber',i.invoice_number,'message','Venta contabilizada y factura de venta generada.');\nend",
    "source_md5": "f21d39261ced06bbc3d1aa1a1c60fcda",
    "source_sha256": "e23136d69d67df42365993965c3c322712d9fc7ab8368072e68b78d252a93247",
    "source_bytes": 7931,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_master_private",
    "name": "asset",
    "identity_arguments": "p_id bigint",
    "source": "\ndeclare r public.asset;begin select * into r from public.asset where asset_id=p_id and subsidiary_id=asset_posting_private.identity() for update;if not found then raise exception using errcode='42501',message='Activo no disponible en la subsidiaria activa.';end if;return r;end",
    "source_md5": "390c255a636c3fafac0e83ce23947fed",
    "source_sha256": "c006399b01ac19756ac5386b85f2992a45aa65d91f6ed242355ead393132598b",
    "source_bytes": 278,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "access",
    "identity_arguments": "p_type text, p_action text",
    "source": "\ndeclare resource text:=asset_operation_private.resource(p_type);begin if resource is null then raise exception using errcode='22023',message='Tipo de operación inválido.';end if;return asset_posting_private.access(resource,p_action);end",
    "source_md5": "db9775099bf4b6d7f195d19ef3041fba",
    "source_sha256": "f54e45aa335af32329b919df65cb6f6243b3433935111d0733afa771604c4e68",
    "source_bytes": 239,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "record",
    "identity_arguments": "p_type text, p_id bigint",
    "source": "\ndeclare r jsonb;again jsonb;a public.asset;sid bigint:=asset_posting_private.identity();tab text;key text;begin\n tab:=case p_type when 'TRANSFER' then 'asset_transfer' when 'DISPOSAL' then 'asset_disposal' when 'MAINTENANCE' then 'asset_maintenance' end;\n key:=case p_type when 'TRANSFER' then 'transfer_id' when 'DISPOSAL' then 'disposal_id' when 'MAINTENANCE' then 'maintenance_id' end;\n if tab is null then raise exception using errcode='22023',message='Tipo inválido.';end if;\n execute format('select to_jsonb(x) from public.%I x join public.asset a using(asset_id) where x.%I=$1 and a.subsidiary_id=$2',tab,key) into r using p_id,sid;\n if r is null or(p_type='TRANSFER' and (r->>'source_subsidiary_id')::bigint is distinct from sid) then raise exception using errcode='42501',message='Operación no disponible en la subsidiaria activa.';end if;\n a:=asset_master_private.asset((r->>'asset_id')::bigint);\n execute format('select to_jsonb(x) from public.%I x where %I=$1 for update',tab,key) into again using p_id;\n if again is null or again->>'asset_id' is distinct from r->>'asset_id' then raise exception using errcode='55000',message='La operación cambió; vuelva a consultarla.';end if;return again;\nend",
    "source_md5": "33798ef0dead17abdc754c887cf6d424",
    "source_sha256": "f3a5ba61b9c0766a60defac3b84c24475a69d18a8eb2e79cb7154f488c25c0ff",
    "source_bytes": 1213,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "sale_exit_lines",
    "identity_arguments": "p_lines jsonb, p_account bigint, p_amount numeric, a asset",
    "source": "\n select coalesce(jsonb_agg(x order by n) filter(where not(coalesce(x->>'note','') like 'Cobro / CxC %' or x->>'note'='Impuesto por pagar')),'[]')\n ||case when p_amount>0 then jsonb_build_array(asset_operation_private.disposal_line(p_account,p_amount,0,'Compensación ingreso factura de venta del activo',a)) else '[]'::jsonb end\n from jsonb_array_elements(p_lines) with ordinality e(x,n)\n",
    "source_md5": "a89ee21b3bf3862e478a7d55956b34b5",
    "source_sha256": "711800caa674040da4b21f561d628c94359bb5c5ba02270f17116b033f635157",
    "source_bytes": 389,
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql"
  },
  {
    "schema": "asset_posting_private",
    "name": "identity",
    "identity_arguments": "",
    "source": "\ndeclare sid bigint:=public.active_subsidiary_id();begin\n if auth.uid() is null or public.app_user_id() is null or public.app_active_role_id() is null or sid is null\n or not exists(select 1 from public.user_subsidiaries where user_id=public.app_user_id() and subsidiary_id=sid)\n then raise exception using errcode='42501',message='Seleccione usuario, rol y subsidiaria autorizados.';end if;return sid;\nend",
    "source_md5": "0cc5136e45a5c3e65cfeccc599d776d5",
    "source_sha256": "9ad9d779976a854650acf850c0ee43f26652cdbb861cf44e5fdd519d5cde6ae0",
    "source_bytes": 405,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_posting_private",
    "name": "period",
    "identity_arguments": "p_date date",
    "source": "\ndeclare id bigint;sid bigint:=asset_posting_private.identity();begin\n select fiscal_period_id into id from public.fiscal_periods where subsidiary_id=sid and p_date between start_date and end_date\n and not is_closed and not coalesce(gl_closed,false) and not coalesce(is_inactive,false) order by start_date desc,fiscal_period_id desc limit 1 for share;\n if id is null then raise exception using errcode='55000',message='La fecha requiere un período contable abierto.';end if;return id;\nend",
    "source_md5": "4bd62c472bf0bf6a766863d00c22d259",
    "source_sha256": "acde8b1c32272bf31589b39c4a329fbc9fb9757fa22cc242c71433bea5c3192b",
    "source_bytes": 489,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "public",
    "name": "fixed_asset_disposal_before_invoice",
    "identity_arguments": "p_action text, p_payload jsonb",
    "source": "\r\ndeclare sid bigint;aid bigint;dt date;pid bigint;a public.asset;c public.asset_category;cfg public.asset_disposal_settings;\r\n v jsonb;lines jsonb:='[]';entry jsonb;result jsonb;item jsonb;amount numeric;rate numeric:=1;tax numeric:=0;tax_rate numeric:=0;\r\n net numeric;gain numeric;acc numeric;imp numeric;cost numeric;book numeric;due numeric;cur bigint;base_cur bigint;\r\n collection bigint;customer bigint;tax_code bigint;tax_account bigint;jid bigint;tid bigint;did bigint;request uuid;old public.asset_disposal;\r\n reverse_dt date;line record;cut record;impact bigint;number text;key text;account_key bigint;\r\nbegin\r\n if p_action not in ('OPTIONS','SETTINGS','PREVIEW','POST','CUT','REVERSE') then raise exception using errcode='22023',message='Acción inválida.';end if;\r\n sid:=asset_operation_private.access('DISPOSAL',case when p_action='REVERSE' then 'delete' when p_action in ('POST','CUT') then 'create' else 'view' end);\r\n select currency_id into base_cur from public.subsidiaries where subsidiary_id=sid;\r\n select * into cfg from public.asset_disposal_settings where subsidiary_id=sid;\r\n if p_action='SETTINGS' then\r\n  perform asset_posting_private.access('fixed-assets:asset-categories','edit');\r\n  foreach key in array array['loss_account_id','sale_loss_account_id','gain_account_id','impairment_account_id'] loop\r\n   account_key:=nullif(p_payload->>key,'')::bigint;if account_key is not null then\r\n    perform asset_posting_private.account(account_key);\r\n    if not exists(select 1 from public.chart_accounts where account_id=account_key and category=case key when 'gain_account_id' then 'Ingreso' when 'impairment_account_id' then 'Activo' else 'Gasto' end) then raise exception using errcode='22023',message='Las cuentas de salida deben corresponder a gasto, ingreso o deterioro acumulado según su uso.';end if;\r\n   end if;\r\n  end loop;\r\n  insert into public.asset_disposal_settings values(sid,nullif(p_payload->>'loss_account_id','')::bigint,nullif(p_payload->>'sale_loss_account_id','')::bigint,nullif(p_payload->>'gain_account_id','')::bigint,nullif(p_payload->>'impairment_account_id','')::bigint)\r\n  on conflict(subsidiary_id) do update set loss_account_id=excluded.loss_account_id,sale_loss_account_id=excluded.sale_loss_account_id,gain_account_id=excluded.gain_account_id,impairment_account_id=excluded.impairment_account_id;\r\n  return jsonb_build_object('message','Cuentas de salida guardadas para la subsidiaria.');\r\n end if;\r\n if p_action='OPTIONS' then\r\n  return jsonb_build_object('settings',to_jsonb(cfg),'canConfigure',asset_posting_private.allowed('fixed-assets:asset-categories','edit'),\r\n   'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',x.account_id,'name',x.account_number||' · '||x.account_name) order by x.account_number) from public.chart_accounts x join public.account_subsidiaries s using(account_id) where s.subsidiary_id=sid and s.is_active and x.accepts_entries and not x.is_inactive),'[]'),\r\n   'customers',coalesce((select jsonb_agg(jsonb_build_object('id',x.customer_id,'name',x.company_name) order by x.company_name) from public.customers x where x.primary_subsidiary_id=sid or exists(select 1 from public.entity_subsidiaries s where s.customer_id=x.customer_id and s.subsidiary_id=sid)),'[]'),\r\n   'currencies',coalesce((select jsonb_agg(jsonb_build_object('id',x.currency_id,'name',x.currency_code)) from public.currencies x join public.subsidiary_currencies s using(currency_id) where s.subsidiary_id=sid),'[]'),\r\n   'taxes',coalesce((select jsonb_agg(jsonb_build_object('id',x.tax_code_id,'name',x.code_name,'rate',x.rate_percentage)) from public.tax_codes x where x.subsidiary_id=sid and not x.is_withholding and not coalesce(x.is_import_tax,false)),'[]'),'currencyId',base_cur);\r\n end if;\r\n if p_action='REVERSE' then\r\n  did:=(p_payload->>'id')::bigint;v:=asset_operation_private.record('DISPOSAL',did);select * into old from public.asset_disposal where disposal_id=did;\r\n  if old.reversed_at is not null then return jsonb_build_object('id',did,'journalId',old.reversal_journal_id,'message','La operación ya fue reversada.');end if;\r\n  if old.journal_id is null then raise exception using errcode='55000',message='La operación histórica no tiene asiento automático; revise su contabilidad antes de revertirla.';end if;\r\n  aid:=old.asset_id;a:=asset_master_private.asset(aid);reverse_dt:=(p_payload->>'date')::date;\r\n  if reverse_dt<old.disposal_date or nullif(trim(p_payload->>'note'),'') is null then raise exception using errcode='22023',message='Indique fecha posterior o igual a la salida y motivo de reversión.';end if;\r\n  pid:=asset_posting_private.period(reverse_dt);perform asset_operation_private.date(aid,reverse_dt,'DISPOSAL',did);\r\n  if a.status<>'BAJA' then raise exception using errcode='55000',message='El estado del activo cambió.';end if;\r\n  if exists(select 1 from public.journal where reversed_from_journal_id=old.journal_id) then raise exception using errcode='55000',message='El asiento tiene otra reversión; revise su historial.';end if;\r\n  for line in select * from public.journal_line where journal_id=old.journal_id order by journal_line_id loop\r\n   perform asset_posting_private.account(line.account_id);\r\n   lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(line.account_id,line.credit,line.debit,'Reversión '||old.disposal_number,a)||jsonb_build_object('entity_type',line.entity_type,'entity_id',line.customer_id,'customer_id',line.customer_id));\r\n  end loop;\r\n  entry:=jsonb_build_object('journal_date',reverse_dt,'currency_id',base_cur,'fiscal_period_id',pid,'exchange_rate',1,'journal_type',(select name from public.transaction_types where abbreviation='ASI_DIA' limit 1),'memo','Reversión '||old.disposal_number||' · '||(p_payload->>'note'),'lines',lines);\r\n  jid:=asset_operation_private.post_disposal_journal(entry,sid,aid,'REVERSE',old.journal_id);\r\n  update public.asset_disposal set reversed_at=now(),reversal_journal_id=jid,reversal_date=reverse_dt,reversal_note=p_payload->>'note' where disposal_id=did;\r\n  update public.asset set status='ACTIVO' where asset_id=aid;\r\n  return jsonb_build_object('id',did,'journalId',jid,'number',old.disposal_number,'message','Salida reversada; activo reactivado.');\r\n end if;\r\n aid:=(p_payload->>'asset_id')::bigint;dt:=(p_payload->>'date')::date;a:=asset_master_private.asset(aid);pid:=asset_posting_private.period(dt);\r\n if p_action='POST' then\r\n  request:=nullif(p_payload->>'request_id','')::uuid;if request is null then raise exception using errcode='22023',message='Falta la clave de la operación.';end if;\r\n  select * into old from public.asset_disposal where request_id=request;\r\n  if found then\r\n   if old.asset_id<>aid or old.accounting_snapshot->'request' is distinct from p_payload then raise exception using errcode='22023',message='La clave ya corresponde a otra operación.';end if;\r\n   return jsonb_build_object('id',old.disposal_id,'number',old.disposal_number,'journalId',old.journal_id,'message','Operación ya contabilizada.');\r\n  end if;\r\n end if;\r\n v:=asset_operation_private.disposal_values(aid,dt);select * into c from public.asset_category where category_id=a.category_id;\r\n cost:=(v->>'cost')::numeric;acc:=(v->>'accumulated')::numeric;imp:=(v->>'impairment')::numeric;book:=(v->>'bookValue')::numeric;due:=(v->>'cutDue')::numeric;\r\n if p_action='CUT' then\r\n  perform asset_posting_private.access('fixed-assets:asset-depreciations','create');\r\n  if due=0 then return jsonb_build_object('message','La depreciación ya está al corte.');end if;\r\n  perform asset_posting_private.account(c.depreciation_account_id);perform asset_posting_private.account(c.depreciation_expense_account_id);\r\n  lines:=jsonb_build_array(asset_operation_private.disposal_line(c.depreciation_expense_account_id,due,0,'Depreciación al corte '||a.asset_number,a),asset_operation_private.disposal_line(c.depreciation_account_id,0,due,'Depreciación acumulada al corte '||a.asset_number,a));\r\n  entry:=jsonb_build_object('journal_date',dt,'currency_id',base_cur,'fiscal_period_id',pid,'exchange_rate',1,'journal_type',(select name from public.transaction_types where abbreviation='ASI_DIA' limit 1),'memo','Depreciación al corte '||a.asset_number,'lines',lines);\r\n  jid:=asset_operation_private.post_disposal_journal(entry,sid,aid,'CUT');\r\n  select min(g.gl_impact_id) into impact from public.journal j join public.gl_impact g using(transaction_id) where j.journal_id=jid;\r\n  select * into cut from public.asset_depreciation where asset_id=aid and fiscal_period_id=pid and not is_opening_balance for update;\r\n  if cut.depreciation_id is not null then\r\n   -- Preserve every posted cut as a separate journal while the auxiliary stores the cumulative month.\r\n   update public.asset_depreciation set depreciation_date=dt,depreciation_amount=depreciation_amount+due,accumulated_depreciation=acc+due where depreciation_id=cut.depreciation_id;\r\n  else\r\n   insert into public.asset_depreciation(asset_id,depreciation_date,fiscal_period_id,gl_impact_id,depreciation_amount,accumulated_depreciation,depreciated_months,is_opening_balance,disposal_cut_monthly)\r\n   values(aid,dt,pid,impact,due,acc+due,0,false,(v->>'monthly')::numeric);\r\n  end if;\r\n  return jsonb_build_object('journalId',jid,'message','Depreciación proporcional al corte contabilizada.');\r\n end if;\r\n if p_payload->>'disposal_type' is null or p_payload->>'disposal_type' not in ('BAJA','VENTA','DONACION','PERDIDA') or nullif(trim(p_payload->>'note'),'') is null then raise exception using errcode='22023',message='Complete tipo y motivo de salida.';end if;\r\n if exists(select 1 from public.asset_disposal where asset_id=aid and reversed_at is null) or exists(select 1 from public.asset_maintenance where asset_id=aid and status in ('PROGRAMADO','EN PROCESO')) then raise exception using errcode='55000',message='El activo tiene otra salida o un mantenimiento pendiente.';end if;\r\n amount:=coalesce(nullif(p_payload->>'sale_amount','')::numeric,0);if not asset_posting_private.finite(amount) or amount<0 or(p_payload->>'disposal_type'<>'VENTA' and amount<>0) then raise exception using errcode='22023',message='Monto de venta inválido.';end if;\r\n cur:=case when p_payload->>'disposal_type'='VENTA' then coalesce(nullif(p_payload->>'currency_id','')::bigint,base_cur) else base_cur end;\r\n if not exists(select 1 from public.subsidiary_currencies where subsidiary_id=sid and currency_id=cur) then raise exception using errcode='42501',message='Moneda no autorizada.';end if;\r\n if cur<>base_cur then select spot_rate into rate from public.exchange_rates where from_currency_id=cur and to_currency_id=base_cur and effective_date=dt order by exchange_rate_id desc limit 1;if rate is null or not asset_posting_private.finite(rate) or rate<=0 then raise exception using errcode='55000',message='Configure el tipo de cambio de la fecha de venta.';end if;end if;\r\n if p_payload->>'disposal_type'='VENTA' then\r\n  customer:=nullif(p_payload->>'customer_id','')::bigint;collection:=nullif(p_payload->>'collection_account_id','')::bigint;tax_code:=nullif(p_payload->>'tax_code_id','')::bigint;\r\n  if customer is null or not exists(select 1 from public.customers x where x.customer_id=customer and(x.primary_subsidiary_id=sid or exists(select 1 from public.entity_subsidiaries s where s.customer_id=x.customer_id and s.subsidiary_id=sid))) then raise exception using errcode='42501',message='Seleccione un cliente de la subsidiaria.';end if;\r\n  if nullif(trim(p_payload->>'invoice_reference'),'') is null then raise exception using errcode='22023',message='Indique la referencia de la factura externa.';end if;\r\n  if exists(select 1 from public.invoice where subsidiary_id=sid and invoice_number=trim(p_payload->>'invoice_reference') and invoice_id is distinct from nullif(current_setting('app.asset_sale_invoice_id',true),'')::bigint) or exists(select 1 from public.asset_disposal d join public.asset x using(asset_id) where x.subsidiary_id=sid and d.invoice_reference=trim(p_payload->>'invoice_reference') and d.reversed_at is null) then raise exception using errcode='55000',message='La factura ya está registrada: evite duplicar el ingreso y el impuesto.';end if;\r\n  perform asset_posting_private.account(collection);\r\n  if not exists(select 1 from public.chart_accounts where account_id=collection and category='Activo') then raise exception using errcode='22023',message='La cuenta de cobro o CxC debe ser una cuenta de activo.';end if;\r\n  if tax_code is not null then\r\n   select x.rate_percentage,t.liability_account_id into tax_rate,tax_account from public.tax_codes x join public.tax_types t using(tax_type_id) where x.tax_code_id=tax_code and x.subsidiary_id=sid and not x.is_withholding and not coalesce(x.is_import_tax,false);\r\n   if tax_rate is null or not asset_posting_private.finite(tax_rate) or tax_rate<0 then raise exception using errcode='22023',message='Código de impuesto inválido.';end if;\r\n  elsif coalesce(p_payload->>'tax_exempt_reason','')='' then raise exception using errcode='22023',message='Seleccione impuesto o indique el motivo de exención.';end if;\r\n  tax:=round(amount*tax_rate/100,6);\r\n end if;\r\n net:=round(amount*rate,6);tax:=round(tax*rate,6);gain:=net-book;\r\n perform asset_posting_private.account(c.asset_account_id);perform asset_posting_private.account(c.depreciation_account_id);\r\n if acc>0 then lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(c.depreciation_account_id,acc,0,'Retiro depreciación acumulada',a));end if;\r\n if imp>0 then perform asset_posting_private.account(cfg.impairment_account_id);lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(cfg.impairment_account_id,imp,0,'Retiro deterioro acumulado',a));end if;\r\n if net+tax>0 then lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(collection,net+tax,0,'Cobro / CxC '||trim(p_payload->>'invoice_reference'),a)||jsonb_build_object('entity_type','Cliente','entity_id',customer,'customer_id',customer));end if;\r\n if gain<0 then account_key:=case when p_payload->>'disposal_type'='VENTA' then cfg.sale_loss_account_id else cfg.loss_account_id end;perform asset_posting_private.account(account_key);lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(account_key,-gain,0,'Pérdida por salida',a));end if;\r\n if cost>0 then lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(c.asset_account_id,0,cost,'Retiro costo del activo',a));end if;\r\n if tax>0 then perform asset_posting_private.account(tax_account);lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(tax_account,0,tax,'Impuesto por pagar',a));end if;\r\n if gain>0 then perform asset_posting_private.account(cfg.gain_account_id);lines:=lines||jsonb_build_array(asset_operation_private.disposal_line(cfg.gain_account_id,0,gain,'Utilidad en venta',a));end if;\r\n entry:=jsonb_build_object('journal_date',dt,'currency_id',base_cur,'fiscal_period_id',pid,'exchange_rate',1,'journal_type',(select name from public.transaction_types where abbreviation='ASI_DIA' limit 1),'memo',(p_payload->>'disposal_type')||' '||a.asset_number||' · '||(p_payload->>'note'),'lines',lines);\r\n perform journal_entry_private.validate_payload(entry,sid);\r\n result:=v||jsonb_build_object('lines',lines,'saleLocal',net,'taxAmount',tax,'gainLoss',gain,'exchangeRate',rate,'canPost',due=0,'message',case when due>0 then 'Contabilice la depreciación al corte antes de confirmar.' else 'Asiento listo para contabilizar.' end);\r\n if p_action='PREVIEW' then return result;end if;\r\n if due>0 then raise exception using errcode='55000',message='Debe contabilizar la depreciación al corte antes de la salida.';end if;\r\n jid:=asset_operation_private.post_disposal_journal(entry,sid,aid,'DISPOSAL');\r\n select transaction_id into tid from public.journal where journal_id=jid;\r\n if tid is null or not exists(select 1 from public.gl_impact where transaction_id=tid) then raise exception using errcode='55000',message='El asiento no generó movimientos en el libro mayor.';end if;\r\n number:=asset_operation_private.asset_operation_number('BAJ-ACT','asset_disposal','disposal_number');\r\n insert into public.asset_disposal(disposal_date,asset_id,transaction_id,disposal_type,sale_amount,gain_loss_amount,disposal_number,book_value,accumulated_depreciation,note,journal_id,customer_id,currency_id,exchange_rate,tax_code_id,tax_amount,impairment_amount,invoice_reference,collection_account_id,request_id,accounting_snapshot)\r\n values(dt,aid,tid,p_payload->>'disposal_type',amount,gain,number,book,acc,p_payload->>'note',jid,customer,cur,rate,tax_code,tax,imp,nullif(trim(p_payload->>'invoice_reference'),''),collection,request,result||jsonb_build_object('request',p_payload)) returning disposal_id into did;\r\n update public.asset set status='BAJA' where asset_id=aid;\r\n return jsonb_build_object('id',did,'number',number,'journalId',jid,'message','Salida y asiento contabilizados correctamente.');\r\nend",
    "source_md5": "657c6ce1a7fb26fe41dc57529c9b4ede",
    "source_sha256": "c94183dc7d3759bba794b34fc12cf87aa66ef8943731ec72a9be928a271a51ef",
    "source_bytes": 16955,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "date",
    "identity_arguments": "p_asset bigint, p_date date, p_type text, p_id bigint",
    "source": "\ndeclare a public.asset;begin\n a:=asset_master_private.asset(p_asset);perform asset_posting_private.period(p_date);\n if a.opening_reversed_at is not null or p_date<a.purchase_date or(a.is_opening_balance and p_date<=(select opening_date from public.opening_balance_runs where id=a.opening_run_id)) then raise exception using errcode='55000',message='La fecha o apertura del activo impide la operación.';end if;\n if exists(select 1 from public.asset_depreciation where asset_id=p_asset and not is_opening_balance and depreciation_date>p_date)\n or exists(select 1 from public.asset_revaluation where asset_id=p_asset and revaluation_date>p_date)\n or exists(select 1 from public.asset_impairment where asset_id=p_asset and assessment_date>p_date)\n or exists(select 1 from public.asset_transfer where asset_id=p_asset and transfer_date>p_date and(p_type<>'TRANSFER' or transfer_id is distinct from p_id))\n or exists(select 1 from public.asset_disposal where asset_id=p_asset and disposal_date>p_date and(p_type<>'DISPOSAL' or disposal_id is distinct from p_id))\n or exists(select 1 from public.asset_maintenance where asset_id=p_asset and status='COMPLETADO' and coalesce(completion_date,maintenance_date)>p_date and(p_type<>'MAINTENANCE' or maintenance_id is distinct from p_id)) then raise exception using errcode='55000',message='El activo tiene movimientos posteriores; revise su historial.';end if;\nend",
    "source_md5": "151aa6f3481b9667e292a08eb004a11e",
    "source_sha256": "eaf120079d6b6519ba0b135bcece5c4e3f41dd4821f9dedf15f66dce6d5c39c8",
    "source_bytes": 1404,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "disposal_line",
    "identity_arguments": "p_account bigint, p_debit numeric, p_credit numeric, p_note text, a asset",
    "source": "\r\n select jsonb_build_object('account_id',p_account,'debit',p_debit,'credit',p_credit,'note',p_note,\r\n 'department_id',a.department_id,'cost_center_id',a.cost_center_id,'class_id',a.class_id,'location_id',a.location_id)\r\n",
    "source_md5": "e36335b211a3eea0a2e8b0d0c2ea4bd9",
    "source_sha256": "da3cfbf3a222454c19c65f81bb6d63fe96caca0935b946d62087095ee1d7c767",
    "source_bytes": 221,
    "owner": "postgres",
    "security_definer": false,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "sql"
  },
  {
    "schema": "asset_operation_private",
    "name": "disposal_values",
    "identity_arguments": "p_asset bigint, p_date date",
    "source": "\r\ndeclare a public.asset;c public.asset_category;acc numeric;imp numeric;months integer;monthly numeric;due numeric:=0;\r\n month_start date:=date_trunc('month',p_date)::date;baseline date;period_end date;row_cut record;\r\nbegin\r\n a:=asset_master_private.asset(p_asset);select * into c from public.asset_category where category_id=a.category_id for share;\r\n perform asset_operation_private.date(p_asset,p_date,'DISPOSAL');\r\n if a.status<>'ACTIVO' then raise exception using errcode='55000',message='El activo ya está en BAJA.';end if;\r\n if exists(select 1 from public.asset_revaluation where asset_id=p_asset) then raise exception using errcode='55000',message='El activo tiene revaluaciones: concilie su costo contable antes de la salida.';end if;\r\n if exists(select 1 from public.asset_impairment where asset_id=p_asset and (transaction_id is null or not asset_posting_private.finite(impairment_loss) or impairment_loss<0)) then raise exception using errcode='55000',message='El deterioro debe estar contabilizado antes de la salida.';end if;\r\n select coalesce(sum(depreciation_amount),0),coalesce(sum(depreciated_months),0)::integer into acc,months from public.asset_depreciation where asset_id=p_asset;\r\n select coalesce(sum(impairment_loss),0) into imp from public.asset_impairment where asset_id=p_asset and assessment_date<=p_date;\r\n if not asset_posting_private.finite(a.purchase_cost) or not asset_posting_private.finite(acc) or not asset_posting_private.finite(imp) or least(a.purchase_cost,acc,imp)<0 or acc+imp>a.purchase_cost then raise exception using errcode='55000',message='Los saldos del activo no son válidos.';end if;\r\n if a.exchange_rate<>1 or a.currency_id<>(select currency_id from public.subsidiaries where subsidiary_id=a.subsidiary_id) then raise exception using errcode='55000',message='Concilie el activo a moneda funcional antes de contabilizar su salida.';end if;\r\n baseline:=a.in_service_date;\r\n if a.is_opening_balance then select greatest(baseline,opening_date+1) into baseline from public.opening_balance_runs where id=a.opening_run_id;end if;\r\n if c.depreciation_method<>'No Depreciable' and acc<greatest(a.purchase_cost-a.purchase_cost*coalesce(c.residual_value_percentage,0)/100-imp,0) then\r\n  if exists(select 1 from generate_series(date_trunc('month',baseline)::date,month_start-interval '1 month',interval '1 month') m\r\n   where not exists(select 1 from public.asset_depreciation d where d.asset_id=p_asset and not d.is_opening_balance and date_trunc('month',d.depreciation_date)=m and d.depreciation_date>=(m+interval '1 month -1 day')::date)) then\r\n   raise exception using errcode='55000',message='Hay meses pendientes: contabilice la depreciación hasta el mes anterior a la operación.';\r\n  end if;\r\n  select * into row_cut from public.asset_depreciation where asset_id=p_asset and not is_opening_balance and depreciation_date>=month_start order by depreciation_date desc limit 1;\r\n  if row_cut.depreciation_id is not null then\r\n   if row_cut.disposal_cut_monthly is not null then\r\n    monthly:=row_cut.disposal_cut_monthly;\r\n    due:=greatest(round(monthly*(p_date-greatest(month_start,baseline)+1)::numeric/extract(day from (month_start+interval '1 month -1 day')),6)-row_cut.depreciation_amount,0);\r\n   elsif row_cut.depreciation_date<>p_date or p_date<>(month_start+interval '1 month -1 day')::date then raise exception using errcode='55000',message='La depreciación del mes no corresponde al corte solicitado.';\r\n   end if;\r\n  elsif p_date>=baseline then\r\n   monthly:=least(public.fixed_asset_period_depreciation(a.purchase_cost,c.residual_value_percentage,c.useful_life_months,c.depreciation_method,months,acc),greatest(a.purchase_cost-acc-imp-a.purchase_cost*coalesce(c.residual_value_percentage,0)/100,0));\r\n   due:=greatest(round(monthly*(p_date-greatest(month_start,baseline)+1)::numeric/extract(day from (month_start+interval '1 month -1 day')),6),0);\r\n  end if;\r\n end if;\r\n return jsonb_build_object('cost',a.purchase_cost,'accumulated',acc,'impairment',imp,'bookValue',a.purchase_cost-acc-imp,'cutDue',due,'monthly',coalesce(monthly,0));\r\nend",
    "source_md5": "a14cc8c429b86b9f357b13714a5a2476",
    "source_sha256": "7a929521e86f82500de591583cc05d41061919e115304675628c7ecbd66ba48c",
    "source_bytes": 4100,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_operation_private",
    "name": "post_disposal_journal",
    "identity_arguments": "p_entry jsonb, p_sid bigint, p_asset bigint, p_kind text, p_reversed bigint",
    "source": "\ndeclare jid bigint;previous text:=coalesce(current_setting('app.asset_proposal_internal',true),'');previous_reversal text:=coalesce(current_setting('app.asset_disposal_reverse',true),'');begin\n if p_kind='DISPOSAL' and nullif(current_setting('app.asset_sale_invoice_id',true),'') is not null then\n  p_entry:=jsonb_set(p_entry,'{lines}',asset_operation_private.sale_exit_lines(p_entry->'lines',\n   (select l.account_id from public.sales_invoice_line l where l.invoice_id=current_setting('app.asset_sale_invoice_id')::bigint order by l.line_id limit 1),\n   (select round(sum(l.amount)*i.exchange_rate,6) from public.sales_invoice_line l join public.invoice i using(invoice_id) where l.invoice_id=current_setting('app.asset_sale_invoice_id')::bigint group by i.exchange_rate),\n   asset_master_private.asset(p_asset)));\n end if;\n perform journal_entry_private.validate_payload(p_entry,p_sid);\n perform set_config('app.asset_proposal_internal','1',true);\n jid:=journal_entry_private.create_journal_entry(p_entry);\n if p_reversed is not null then\n  perform set_config('app.asset_disposal_reverse',p_reversed::text,true);\n  update public.journal set reversed_from_journal_id=p_reversed where journal_id=jid;\n  perform set_config('app.asset_disposal_reverse',previous_reversal,true);\n end if;\n perform public.sync_journal_gl_impacts(jid);\n if not exists(select 1 from public.journal j join public.gl_impact g using(transaction_id) where j.journal_id=jid) then raise exception using errcode='55000',message='El asiento no generó movimientos en el libro mayor.';end if;\n insert into asset_operation_private.disposal_journal_links values(jid,p_asset,p_kind);\n perform set_config('app.asset_proposal_internal',previous,true);\n return jid;\nend",
    "source_md5": "155596002761f515fbe1fad4976a181e",
    "source_sha256": "407eb3705a0bba6486263d3c6e1c618e8ffbec5d1f72ac949aeee5695eff33b1",
    "source_bytes": 1732,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  },
  {
    "schema": "asset_posting_private",
    "name": "account",
    "identity_arguments": "p_id bigint",
    "source": "\nbegin if not exists(select 1 from public.chart_accounts a join public.account_subsidiaries s using(account_id) where a.account_id=p_id and s.subsidiary_id=asset_posting_private.identity() and s.is_active and a.accepts_entries and not a.is_inactive)\n then raise exception using errcode='42501',message='La cuenta contable no está habilitada para la subsidiaria activa.';end if;end",
    "source_md5": "31e89402301ba7fe787e079e6016783f",
    "source_sha256": "aed3ef612479e2276ebef3a89b82bd5f05765f236f23d45a203027be8c8796b8",
    "source_bytes": 381,
    "owner": "postgres",
    "security_definer": true,
    "configuration": [
      "search_path=pg_catalog, public, pg_temp"
    ],
    "language": "plpgsql"
  }
];
