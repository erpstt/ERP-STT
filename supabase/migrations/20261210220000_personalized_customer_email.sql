alter table public.comunicaciones_logs drop constraint comunicaciones_subject;
alter table public.comunicaciones_logs add constraint comunicaciones_subject check(
 (tipo_notificacion='PAGO_PROVEEDOR' and payment_id is not null and customer_id is null)
 or(tipo_notificacion='ESTADO_CUENTA' and payment_id is null and customer_id is not null and fecha_corte is not null)
 or(tipo_notificacion='CORREO_CLIENTE' and payment_id is null and customer_id is not null)
);
create unique index customer_personal_mail_request on public.comunicaciones_logs(id_subsidiaria,customer_id,fingerprint)where tipo_notificacion='CORREO_CLIENTE';
create table statement_reply_private.customer_mail(
 communication_id uuid primary key references public.comunicaciones_logs(id),files jsonb not null default '[]'
);
alter table statement_reply_private.customer_mail enable row level security;
revoke all on statement_reply_private.customer_mail from public,anon,authenticated,service_role;

create function public.statement_communication_access(p_customer bigint,p_sid bigint default null)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=statement_access_private.enter('send',p_sid);
begin
 if not exists(select 1 from public.entity_subsidiaries where customer_id=p_customer and subsidiary_id=sid) then raise exception using errcode='42501',message='Cliente no disponible en la subsidiaria.';end if;
 return(select jsonb_build_object('email',email)from public.customers where customer_id=p_customer);
end $$;
revoke all on function public.statement_communication_access(bigint,bigint)from public,anon,service_role;
grant execute on function public.statement_communication_access(bigint,bigint)to authenticated;

create function public.customer_email_enqueue(p_customer bigint,p_subject text,p_body text,p_files jsonb,p_request uuid,p_sid bigint default null)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=statement_access_private.enter('send',p_sid);recipient text;k uuid;f jsonb;total bigint:=0;
begin
 if p_request is null or length(trim(coalesce(p_subject,'')))not between 3 and 200 or p_subject~E'[\r\n]' or length(trim(coalesce(p_body,'')))not between 2 and 20000 then raise exception 'Revise el asunto y el mensaje.';end if;
 if jsonb_typeof(p_files)is distinct from 'array' or jsonb_array_length(p_files)>6 then raise exception 'Puede adjuntar hasta seis archivos.';end if;
 for f in select value from jsonb_array_elements(p_files) loop
  if length(coalesce(f->>'name',''))not between 1 and 255 or coalesce((f->>'size')::bigint,0)not between 1 and 5242880 or length(coalesce(f->>'data',''))>6990800 then raise exception 'Archivo inválido o demasiado grande.';end if;
  if length(coalesce(f->>'data',''))>((f->>'size')::bigint+2)/3*4+200 or jsonb_typeof(f->'inline')is distinct from 'boolean' then raise exception 'Los datos del archivo no corresponden al tamaño declarado.';end if;
  total:=total+(f->>'size')::bigint;
 end loop;
 if total>10485760 then raise exception 'Los archivos superan 10 MB.';end if;
 if not exists(select 1 from public.entity_subsidiaries where customer_id=p_customer and subsidiary_id=sid) then raise exception using errcode='42501',message='Cliente no disponible en la subsidiaria.';end if;
 select email into recipient from public.customers where customer_id=p_customer;
 if recipient is null or length(trim(recipient))=0 then raise exception 'El cliente no tiene correo registrado.';end if;
 insert into public.comunicaciones_logs(id_subsidiaria,customer_id,tipo_notificacion,fingerprint,destinatario,estado,payload,asunto_template,cuerpo_template)
 values(sid,p_customer,'CORREO_CLIENTE','MAIL:'||p_request::text,recipient,'PENDIENTE',jsonb_build_object('sent_subject',trim(p_subject),'sent_body',trim(p_body)),trim(p_subject),'Mensaje personalizado')
 on conflict do nothing returning id into k;
 if k is not null then insert into statement_reply_private.customer_mail(communication_id,files)values(k,p_files);
 else select id into k from public.comunicaciones_logs where id_subsidiaria=sid and customer_id=p_customer and tipo_notificacion='CORREO_CLIENTE'and fingerprint='MAIL:'||p_request::text;end if;
 return(select jsonb_build_object('id',id,'estado',estado,'destinatario',destinatario)from public.comunicaciones_logs where id=k);
end $$;
create function public.customer_email_claim()returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare j public.comunicaciones_logs;
begin
 update public.comunicaciones_logs set estado='INCIERTO',ultimo_error='No se pudo confirmar la entrega. Revise el correo antes de reenviar.' where tipo_notificacion='CORREO_CLIENTE' and estado='ENVIANDO'and iniciado_at<now()-interval '5 minutes';
 select * into j from public.comunicaciones_logs where estado='PENDIENTE'and tipo_notificacion='CORREO_CLIENTE'order by created_at for update skip locked limit 1;
 if not found then return null;end if;
 if not exists(select 1 from public.entity_subsidiaries where subsidiary_id=j.id_subsidiaria and customer_id=j.customer_id)or not exists(select 1 from public.customers where customer_id=j.customer_id and email=j.destinatario)then
 update public.comunicaciones_logs set estado='CANCELADO',ultimo_error='Cambió el correo o la asignación del cliente. Registre un nuevo envío.'where id=j.id;return null;end if;
 update public.comunicaciones_logs set estado='ENVIANDO',intentos=intentos+1,lease=gen_random_uuid(),iniciado_at=now()where id=j.id returning * into j;
 insert into public.comunicaciones_intentos(comunicacion_id,estado,destinatario)values(j.id,'ENVIANDO',j.destinatario);
 return to_jsonb(j)||jsonb_build_object('files',(select files from statement_reply_private.customer_mail where communication_id=j.id));
end $$;

create function public.customer_email_file(p_customer bigint,p_communication uuid,p_index integer,p_sid bigint default null)returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare sid bigint:=statement_access_private.enter('get',p_sid);files jsonb;
begin
 if p_index is null or p_index<0 or p_index>5 then raise exception 'Archivo inválido.';end if;
 select m.files into files from statement_reply_private.customer_mail m join public.comunicaciones_logs l on l.id=m.communication_id
 where l.id=p_communication and l.customer_id=p_customer and l.id_subsidiaria=sid and l.tipo_notificacion='CORREO_CLIENTE';
 if files is null or files->p_index is null then raise exception using errcode='42501',message='Archivo no disponible.';end if;
 return files->p_index;
end $$;

-- Extend the existing authorized history/thread and Gmail correlation; preserve ACLs.
do $$ declare signature text;definition text;begin
 foreach signature in array array['public.statement_customer(bigint,date,bigint)','public.statement_reply_claim(text)','public.statement_reply_ingest(text,uuid,jsonb)','public.statement_reply_finish(text,uuid,uuid[],text)','public.statement_reply_history(bigint,bigint)','public.statement_communication_thread(bigint,uuid,bigint)','public.statement_archive_sent_content(uuid,text,text)']loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if definition!~ 'tipo_notificacion\s*=\s*''ESTADO_CUENTA''' then raise exception 'Cambió la función de comunicaciones: %',signature;end if;
  definition:=regexp_replace(definition,'tipo_notificacion\s*=\s*''ESTADO_CUENTA''','tipo_notificacion in(''ESTADO_CUENTA'',''CORREO_CLIENTE'')','g');
  if signature like 'public.statement_customer(%'then definition:=replace(definition,'jsonb_build_object(''id'',l.id,''estado'',','jsonb_build_object(''kind'',l.tipo_notificacion,''subject'',coalesce(l.payload->>''sent_subject'',l.asunto_template),''id'',l.id,''estado'',');end if;
  if signature like 'public.statement_communication_thread(%'then
   definition:=replace(definition,'''cutoff'',l.fecha_corte,','''kind'',l.tipo_notificacion,''cutoff'',l.fecha_corte,''files'',coalesce((select jsonb_agg(jsonb_build_object(''index'',f.ordinality-1,''name'',f.value->>''name'',''mime'',f.value->>''mime'',''size'',f.value->''size'',''inline'',f.value->''inline'')order by f.ordinality)from statement_reply_private.customer_mail m cross join lateral jsonb_array_elements(m.files)with ordinality f(value,ordinality)where m.communication_id=l.id),''[]''::jsonb),');
  end if;
  execute definition;
 end loop;
end $$;
revoke all on function public.customer_email_enqueue(bigint,text,text,jsonb,uuid,bigint),public.customer_email_file(bigint,uuid,integer,bigint)from public,anon,service_role;
grant execute on function public.customer_email_enqueue(bigint,text,text,jsonb,uuid,bigint),public.customer_email_file(bigint,uuid,integer,bigint)to authenticated;
revoke all on function public.customer_email_claim()from public,anon,authenticated;
grant execute on function public.customer_email_claim()to service_role;
notify pgrst,'reload schema';
