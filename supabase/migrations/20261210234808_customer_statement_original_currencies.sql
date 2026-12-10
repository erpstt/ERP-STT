-- Use the established receivable aging engine, including original-currency
-- payment applications and unapplied receipts, without adding unlike units.
do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('public.statement_snapshot(bigint,bigint,date)'::regprocedure);
 marker:='''agingCurrencyMode'',''LOCAL''';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Statement currency mode changed';end if;
 definition:=replace(definition,marker,'''agingCurrencyMode'',''ORIGINAL''');
 definition:=replace(definition,'balance:=coalesce((report->''summary''->>''netBalance'')::numeric,0);','balance:=(report->''summary''->>''netBalance'')::numeric;');
 definition:=replace(definition,'''moneda'',m.currency_code','''moneda'',coalesce(report->''summary''->>''currencyCode'',case when jsonb_array_length(coalesce(report->''summary''->''currencyBreakdown'',''[]''::jsonb))=0 then m.currency_code else ''VARIAS'' end)');
 marker:='return result||';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Statement contact projection changed';end if;
 definition:=replace(definition,marker,$patch$return result||jsonb_build_object('currencyMode','ORIGINAL','currency_groups',
 coalesce((select jsonb_agg(jsonb_build_object('moneda',g->>'currencyCode','saldo_total',(g->>'netBalance')::numeric,
 'summary',g,'rows',coalesce((select jsonb_agg(r)from jsonb_array_elements(rows)r where r->>'currency_code'=g->>'currencyCode'),'[]'::jsonb))order by g->>'currencyCode')
 from jsonb_array_elements(coalesce(report->'summary'->'currencyBreakdown','[]'::jsonb))g
 where abs(coalesce((g->>'subledger')::numeric,0))>0.0000005 or abs(coalesce((g->>'advances')::numeric,0))>0.0000005
 or exists(select 1 from jsonb_array_elements(rows)r where r->>'currency_code'=g->>'currencyCode')),'[]'::jsonb),
 'has_pending',exists(select 1 from jsonb_array_elements(coalesce(report->'summary'->'currencyBreakdown','[]'::jsonb))g where (g->>'netBalance')::numeric>0))||$patch$);
 execute definition;
 definition:=pg_get_functiondef('public.statement_enqueue(bigint,bigint,date,text,text,boolean)'::regprocedure);
 marker:='if (snap->>''saldo_total'')::numeric<=0 then return null;end if;';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Statement eligibility changed';end if;
 execute replace(definition,marker,'if not coalesce((snap->>''has_pending'')::boolean,false) then return null;end if;');
end $$;

create or replace function report_delivery_private.statement_default_template()returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object('subject','Estado de cuenta · {{empresa_nombre}} · {{fecha_corte}}','body','<p>Estimado/a <strong>{{cliente_nombre}}</strong>:</p><p>Adjuntamos su estado de cuenta con fecha de corte al <strong>{{fecha_corte}}</strong>, con documentos y saldos separados por su moneda original.</p><p>Saldos netos por moneda: <strong>{{saldos_por_moneda}}</strong>.</p><p>El PDF detalla los documentos pendientes, sus pagos aplicados y anticipos en cada moneda. Los importes de monedas distintas se presentan por separado.</p>')
$$;
-- Upgrade only the shipped template; preserve personalized messages.
update public.configuraciones_correos set cuerpo_template=report_delivery_private.statement_default_template()->>'body',updated_at=now()
where tipo_notificacion='ESTADO_CUENTA' and cuerpo_template in(
'<p>Estimado/a <strong>{{cliente_nombre}}</strong>:</p><p>Adjuntamos su estado de cuenta con fecha de corte al <strong>{{fecha_corte}}</strong>. El saldo total pendiente es de <strong>{{saldo_total}} {{moneda}}</strong>.</p><p>Le agradecemos revisar en el PDF adjunto el detalle de sus documentos y los pagos aplicados.</p>',
'<p>Estimado/a <strong>{{cliente_nombre}}</strong>,</p><p>Adjunto encontrará su estado de cuenta con fecha de corte al {{fecha_corte}}, por un saldo pendiente de {{saldo_total}} {{moneda}}.</p><p>Le invitamos a revisar el PDF adjunto. Para cualquier consulta, contacte a nuestro departamento de cobros.</p>');
notify pgrst,'reload schema';
