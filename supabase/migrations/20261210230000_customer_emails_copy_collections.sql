-- Read the assigned collections contact only for the outgoing communication's company.
create function statement_reply_private.collections_cc(p_sid bigint,p_to text)returns text
language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select nullif(trim(u.email),'')from public.subsidiaries s join public.users u on u.user_id=s.collections_contact_user_id
 where s.subsidiary_id=p_sid and nullif(trim(u.email),'')is not null
 and not exists(select 1 from regexp_split_to_table(p_to,'[,;]')a where lower(trim(a))=lower(trim(u.email)))
$$;
revoke all on function statement_reply_private.collections_cc(bigint,text)from public,anon,authenticated,service_role;

create function public.customer_communication_claim(p_kind text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare job jsonb;snapshot jsonb;
begin
 if p_kind='ESTADO_CUENTA'then job:=public.statement_claim();
 elsif p_kind='CORREO_CLIENTE'then job:=public.customer_email_claim();
 else raise exception 'Tipo de comunicacion invalido.';end if;
 if job is null then return null;end if;
 update public.comunicaciones_logs set payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object('cc_recipients',statement_reply_private.collections_cc((job->>'id_subsidiaria')::bigint,job->>'destinatario'))
 where id=(job->>'id')::uuid and lease=(job->>'lease')::uuid and estado='ENVIANDO' returning payload into snapshot;
 if not found then raise exception 'No fue posible confirmar el envio.';end if;
 return jsonb_set(job,'{payload}',snapshot);
end $$;
revoke all on function public.customer_communication_claim(text)from public,anon,authenticated;
grant execute on function public.customer_communication_claim(text)to service_role;

do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('public.statement_customer(bigint,date,bigint)'::regprocedure);
 marker:='''kind'',l.tipo_notificacion,';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió el historial de comunicaciones.';end if;
 execute replace(definition,marker,'''cc'',coalesce(l.payload->>''cc_recipients'',''''),''kind'',l.tipo_notificacion,');
 definition:=pg_get_functiondef('public.statement_communication_thread(bigint,uuid,bigint)'::regprocedure);
 marker:='''recipient'',l.destinatario,';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Cambió la consulta de conversaciones.';end if;
 execute replace(definition,marker,'''recipient'',l.destinatario,''cc'',coalesce(l.payload->>''cc_recipients'',''''),');
end $$;
notify pgrst,'reload schema';
