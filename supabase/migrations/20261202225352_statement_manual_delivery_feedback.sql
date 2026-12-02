set local lock_timeout='5s';set local statement_timeout='30s';
-- One trusted standard template for Configuración and manual sends. Existing
-- company templates keep their text; no monthly schedule is enabled here.
create function report_delivery_private.statement_default_template()returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('subject','Estado de cuenta · {{empresa_nombre}} · {{fecha_corte}}','body','<p>Estimado/a <strong>{{cliente_nombre}}</strong>:</p><p>Adjuntamos su estado de cuenta con fecha de corte al <strong>{{fecha_corte}}</strong>. El saldo total pendiente es de <strong>{{saldo_total}} {{moneda}}</strong>.</p><p>Le agradecemos revisar en el PDF adjunto el detalle de sus documentos y los pagos aplicados.</p>')
$$;
revoke all on function report_delivery_private.statement_default_template()from public,anon,authenticated,service_role;
do $$declare definition text;marker text;replacement text;begin
 definition:=pg_get_functiondef('public.statement_enqueue(bigint,bigint,date,text,text,boolean)'::regprocedure);
 marker:='if cfg.id is null or not cfg.activo then raise exception ''Active la plantilla de estados de cuenta en Configuración.'';end if;';
 replacement:=$replacement$if p_auto and(cfg.id is null or not cfg.activo)then raise exception using errcode='22023',message='STATEMENT_AUTOMATIC_DISABLED';end if;
 if cfg.id is null then
  cfg.asunto_template:=report_delivery_private.statement_default_template()->>'subject';
  cfg.cuerpo_template:=report_delivery_private.statement_default_template()->>'body';
 end if;$replacement$;
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió la configuración del envío de estados de cuenta.';end if;
 execute replace(definition,marker,replacement);
 definition:=pg_get_functiondef('public.statement_claim()'::regprocedure);
 marker:='if not exists(select 1 from configuraciones_correos where id_subsidiaria=job.id_subsidiaria and tipo_notificacion=''ESTADO_CUENTA''and activo)';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió la validación de la cola de estados de cuenta.';end if;
 execute replace(definition,marker,'if(coalesce((job.payload->>''automatic'')::boolean,false)and not exists(select 1 from configuraciones_correos where id_subsidiaria=job.id_subsidiaria and tipo_notificacion=''ESTADO_CUENTA''and activo))');
 definition:=pg_get_functiondef('public.statement_settings(text,jsonb)'::regprocedure);
 marker:='return jsonb_build_object(''template'',';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió la lectura de la plantilla de estados de cuenta.';end if;
 execute replace(definition,marker,'return jsonb_build_object(''defaults'',report_delivery_private.statement_default_template())||jsonb_build_object(''template'',');
 definition:=pg_get_functiondef('public.statement_send(bigint,date,text,uuid,bigint)'::regprocedure);
 marker:='raise exception ''El cliente no tiene saldo pendiente al corte.'';';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió la validación del saldo del estado de cuenta.';end if;
 execute replace(definition,marker,'raise exception using errcode=''22023'',message=''STATEMENT_NO_BALANCE'';');
end$$;
notify pgrst,'reload schema';
