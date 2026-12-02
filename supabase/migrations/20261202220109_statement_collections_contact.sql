set local lock_timeout='5s';set local statement_timeout='30s';
-- Enrich only the authorized settings DTO and the trusted, company-scoped snapshot.
-- Replacing the existing definitions retains their OIDs, owners and EXECUTE grants.
do $$declare definition text;marker text;contact text:=$contact$jsonb_build_object('cobros_nombre',coalesce(nullif(btrim(concat_ws(' ',u.first_name,u.last_name)),''),s.collections_contact_name),'cobros_correo',u.email,'cobros_telefono',s.collections_contact_phone)$contact$;begin
 definition:=pg_get_functiondef('public.statement_settings(text,jsonb)'::regprocedure);
 marker:='(select jsonb_build_object(''name'',name,''logo'',logo_url)from subsidiaries where subsidiary_id=sid)';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'La configuración de estados de cuenta cambió; revise la migración.';end if;
 execute replace(definition,marker,'(select jsonb_build_object(''name'',s.name,''logo'',s.logo_url)||'||contact||' from public.subsidiaries s left join public.users u on u.user_id=s.collections_contact_user_id where s.subsidiary_id=sid)');
 definition:=pg_get_functiondef('public.statement_snapshot(bigint,bigint,date)'::regprocedure);
 marker:=' return result;';
 if array_length(string_to_array(definition,marker),1)<>2 or position('cobros_correo'in definition)>0 then raise exception 'El cálculo del estado de cuenta cambió; revise la migración.';end if;
 execute replace(definition,marker,' return result||(select '||contact||' from public.subsidiaries s left join public.users u on u.user_id=s.collections_contact_user_id where s.subsidiary_id=p_sid);');
end$$;
-- Upgrade the original introductory text only; preserve customized templates,
-- subjects, activation flags, schedules and previously queued messages.
update public.configuraciones_correos set cuerpo_template='<p>Estimado/a <strong>{{cliente_nombre}}</strong>:</p><p>Adjuntamos su estado de cuenta con fecha de corte al <strong>{{fecha_corte}}</strong>. El saldo total pendiente es de <strong>{{saldo_total}} {{moneda}}</strong>.</p><p>Le agradecemos revisar en el PDF adjunto el detalle de sus documentos y los pagos aplicados.</p>',updated_at=now()
where tipo_notificacion='ESTADO_CUENTA'and cuerpo_template='<p>Estimado/a <strong>{{cliente_nombre}}</strong>,</p><p>Adjunto encontrará su estado de cuenta con fecha de corte al {{fecha_corte}}, por un saldo pendiente de {{saldo_total}} {{moneda}}.</p><p>Le invitamos a revisar el PDF adjunto. Para cualquier consulta, contacte a nuestro departamento de cobros.</p>';
notify pgrst,'reload schema';
