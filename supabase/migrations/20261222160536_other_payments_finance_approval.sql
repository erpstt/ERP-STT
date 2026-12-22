-- New submissions and resubmissions only: existing instances and decisions are immutable here.
set local lock_timeout='5s';
do $preflight$
begin
 if(select md5(prosrc)from pg_proc where oid='payment_request_private.pr_resolve_payment_request_approver(bigint)'::regprocedure)
  is distinct from '20835d4afea731e9e8748f9410d8cd7c' then
  raise exception 'Unexpected payment routing source; review policy before deployment';
 end if;
end
$preflight$;
create function payment_request_private.pr_finance_approval_step(p_subsidiary_id bigint)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $step$
declare chosen bigint;
begin
 select finance_approver_user_id into chosen from public.subsidiaries where subsidiary_id=p_subsidiary_id for share;
 if chosen is null or not exists(
  select 1 from public.users u join public.user_subsidiaries us using(user_id)
  where u.user_id=chosen and u.is_active and us.subsidiary_id=p_subsidiary_id
   and exists(select 1 from public.user_roles ur join public.roles r using(role_id)
    where ur.user_id=u.user_id and(lower(r.role_name)in('administrador','administrator','admin')
     or exists(select 1 from public.role_access_matrix m where m.role_id=r.role_id and m.can_view
      and m.resource_key in('treasury:payment-requests','accounting:payment-requests'))))
 )then raise exception using errcode='PRF01',
  message='Configure un Aprobador de Finanzas activo, con acceso a la subsidiaria y permiso de consulta de Solicitudes de Pago, antes de enviar la solicitud.';
 end if;
 return jsonb_build_object('approverId',chosen,'roleId',null,'source','FINANCE',
  'levelName','Aprobación de Finanzas','reason','Aprobador de Finanzas configurado en la subsidiaria.');
end
$step$;
revoke all on function payment_request_private.pr_finance_approval_step(bigint) from public,anon,authenticated,service_role;

alter function payment_request_private.pr_resolve_payment_request_approver(bigint)
 rename to pr_resolve_payment_request_approver_before_finance;
revoke all on function payment_request_private.pr_resolve_payment_request_approver_before_finance(bigint) from public,anon,authenticated,service_role;
create function payment_request_private.pr_resolve_payment_request_approver(p_request_id bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $resolve$
declare original jsonb;h public.solicitudes_pago%rowtype;tax boolean;internal boolean;
 steps jsonb;finance jsonb;admin jsonb;first_step jsonb;reason text;
begin
 -- Preserve the established request lock, company scope, dimensions, UP routing
 -- and non-OTROS behavior before considering the new policy.
 original:=payment_request_private.pr_resolve_payment_request_approver_before_finance(p_request_id);
 select *into strict h from public.solicitudes_pago where id=p_request_id and id_subsidiaria=public.active_subsidiary_id();
 if h.tipo_solicitud<>'OTROS' then return original;end if;
 select exists(select 1 from public.solicitudes_pago_lineas l where l.id_solicitud=h.id and l.tipo_tercero='Agencia Tributaria')into tax;
 select exists(select 1 from public.solicitudes_pago_lineas l join public.departments d on d.department_id=l.id_departamento
  where l.id_solicitud=h.id and lower(coalesce(d.type,''))='interno')into internal;
 if not tax and not(internal and original->>'source'in('ADMINISTRATIVE','ADMIN_FALLBACK'))then return original;end if;
 if tax and original->>'source'<>'TAX_SUPERVISOR' then
  raise exception using errcode='PRT01',message='Configure un Supervisor Tributario activo y autorizado en la subsidiaria antes de enviar la solicitud.';
 end if;
 finance:=payment_request_private.pr_finance_approval_step(h.id_subsidiaria);
 admin:=payment_request_private.pr_up_administrative_approval_step(h.id_subsidiaria)
  ||jsonb_build_object('reason','Aprobación administrativa posterior a Finanzas.');
 steps:=case when tax then original->'steps'else '[]'::jsonb end
  ||jsonb_build_array(finance,admin);
 first_step:=steps->0;
 reason:=case when tax then 'Supervisor Tributario, Finanzas y Aprobador Administrativo, en ese orden.'
  else 'Finanzas y Aprobador Administrativo, en ese orden.'end;
 -- Each responsibility remains a separate level even if one person holds both.
 -- The existing wf_act engine handles activation, notification, rejection and logs.
 return original||jsonb_build_object('dynamic',true,'source','MIXED','approverId',first_step->'approverId',
  'roleId',null,'levelName','Aprobación secuencial de Otros Pagos','reason',reason,'steps',steps);
end
$resolve$;
revoke all on function payment_request_private.pr_resolve_payment_request_approver(bigint) from public,anon,authenticated,service_role;
-- Preserve the previous attempt in the request's existing readable history
-- before the established engine replaces a rejected/cancelled instance.
do $archive$
declare definition text;needle text;replacement text;
begin
 definition:=pg_get_functiondef('payment_request_private.wf_start_entity_without_budget(text,bigint,jsonb)'::regprocedure);
 needle:='  if found then delete from public.wf_instances where id=instance_row.id;end if;';
 replacement:=$replace$  if found then
    if p_entity_type='PAYMENT_REQUEST' and dynamic_route
      and exists(select 1 from jsonb_array_elements(route_steps)x where x->>'source'='FINANCE')
      and exists(select 1 from public.solicitudes_pago r where r.id=p_entity_id and r.tipo_solicitud='OTROS') then
      insert into public.solicitudes_pago_eventos(id_solicitud,usuario,fecha,accion,nota)
      select p_entity_id,h.usuario_id,h.fecha_hora,'APROBACION_PREVIA_'||h.accion_tomada,
        concat('Intento anterior. Etapa ',h.nivel,' · ',coalesce(s.nombre_nivel,'Envío a aprobación'),
          '. ',coalesce(h.comentario_motivo,''))
      from public.wf_historial_logs h left join public.wf_instance_steps s
        on s.instance_id=h.instance_id and s.nivel=h.nivel
      where h.instance_id=instance_row.id order by h.id;
    end if;
    delete from public.wf_instances where id=instance_row.id;
  end if;$replace$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Unexpected payment approval restart definition';
 end if;
 execute replace(definition,needle,replacement);
end
$archive$;
notify pgrst,'reload schema';
