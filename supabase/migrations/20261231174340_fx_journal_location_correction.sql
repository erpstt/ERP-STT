-- Owner-only maintenance for missing locations on managed unrealized FX lines.
-- Retain the original FX guard, native actor, immutable history and all FKs.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $patch$declare definition text;needle text:=E'\nbegin\n';replacement text;begin
 definition:=replace(pg_get_functiondef('public.fx_protect_journals()'::regprocedure),E'\r\n',E'\n');
 replacement:=needle||$guard$
  -- A DB-owner engine must have issued the private ticket for this exact row.
  -- Direct client writes keep the original guard and cannot access the ticket.
  if tg_table_name='journal_line'and tg_op='UPDATE'and current_user not in('authenticated','anon','service_role')then
   if journal_location_correction_private.authorized_change(to_jsonb(old),to_jsonb(new))then return new;end if;
  end if;
$guard$;
 if(length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Unexpected FX source guard';end if;
 execute replace(definition,needle,replacement);
end$patch$;

create function journal_location_correction_private.correct_fx_location(
 p_journal_id bigint,p_line_id bigint,p_location_id bigint,p_expected_revision text,
 p_reason text,p_subsidiary_id bigint,p_requested_by bigint
)returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='5s' as $$
declare j public.journal;l public.journal_line;r public.fx_revaluation_runs;
 after_line jsonb;before_controls jsonb;after_controls jsonb;actor jsonb;correction_key uuid;affected integer;
begin
 if p_journal_id is null or p_journal_id<=0 or p_line_id is null or p_line_id<=0 or p_location_id is null or p_location_id<=0
  or p_expected_revision is null or p_expected_revision!~'^[a-f0-9]{32}$'or p_reason is null or length(btrim(p_reason))not between 20 and 1000 then
  raise exception using errcode='22023',message='Revise la partida, ubicación, revisión y motivo de la corrección.';end if;
 if not exists(select 1 from public.users u join public.user_subsidiaries us using(user_id)
  join public.user_roles ur using(user_id)join public.roles role using(role_id)
  where u.user_id=p_requested_by and u.is_active and us.subsidiary_id=p_subsidiary_id
   and lower(role.role_name)in('administrador','administrator','admin'))then
  raise exception using errcode='42501',message='El administrador solicitante no tiene acceso a esta subsidiaria.';end if;
 -- Same run-before-journal order as FX execute/cancel. Recheck every reference
 -- after locking; a numbered DIF_CAM alone never proves the managed source.
 select run.*into r from public.fx_revaluation_runs run join public.journal source on source.fx_revaluation_run_id=run.run_id
 where source.journal_id=p_journal_id and source.subsidiary_id=p_subsidiary_id and run.subsidiary_id=p_subsidiary_id for update of run;
 if not found then raise exception using errcode='42501',message='La revaluación no está disponible en esta subsidiaria.';end if;
 select *into j from public.journal where journal_id=p_journal_id and subsidiary_id=p_subsidiary_id for update;
 if not found or j.fx_revaluation_run_id is distinct from r.run_id or j.status is distinct from 'CONTABILIZADO'
  or r.status is null or r.status not in('CONTABILIZADO','REVERSADO')or not coalesce(j.journal_id=any(array[r.journal_id,r.reversal_journal_id,r.cancellation_journal_id,r.cancellation_reversal_id]),false)
  or not exists(select 1 from public."transaction"t where t.transaction_id=j.transaction_id and t.subsidiary_id=j.subsidiary_id)then
  raise exception using errcode='55000',message='El asiento no coincide con la revaluación contabilizada.';end if;
 select *into l from public.journal_line where journal_line_id=p_line_id and journal_id=j.journal_id for update;
 if not found then raise exception using errcode='42501',message='La partida no pertenece al asiento seleccionado.';end if;
 if not exists(select 1 from public.chart_accounts a where a.account_id=l.account_id and a.account_id in(r.gain_account_id,r.loss_account_id)
  and a.account_number in('422002','632002'))then
  raise exception using errcode='55000',message='Seleccione una partida de ganancia o pérdida cambiaria no realizada.';end if;
 if not exists(select 1 from public.locations loc join public.location_subsidiaries s using(location_id)
  where loc.location_id=p_location_id and s.subsidiary_id=j.subsidiary_id)then
  raise exception using errcode='42501',message='La ubicación no está habilitada para esta subsidiaria.';end if;
 if md5(to_jsonb(l)::text)<>p_expected_revision then raise exception using errcode='PJL01',message='La partida cambió; vuelva a revisarla.';end if;
 if l.location_id=p_location_id then return jsonb_build_object('success',true,'unchanged',true,'lineId',l.journal_line_id);end if;
 if l.location_id is not null then raise exception using errcode='55000',message='Esta corrección solo completa ubicaciones faltantes.';end if;
 before_controls:=journal_location_correction_private.controls(j.journal_id,l.journal_line_id)
  ||jsonb_build_object('fxRun',md5(to_jsonb(r)::text));
 actor:=public.resolve_audit_actor();
 insert into journal_location_correction_private.write_context(transaction_key,backend_pid,journal_line_id,before_row,new_location_id)
 values(txid_current(),pg_backend_pid(),l.journal_line_id,to_jsonb(l),p_location_id);
 update public.journal_line set location_id=p_location_id where journal_line_id=l.journal_line_id returning to_jsonb(journal_line)into after_line;
 get diagnostics affected=row_count;
 if affected<>1 or(after_line->>'location_id')::bigint<>p_location_id or not journal_location_correction_private.authorized_change(to_jsonb(l),after_line)then
  raise exception using errcode='55000',message='La corrección intentó cambiar datos distintos de la ubicación.';end if;
 after_controls:=journal_location_correction_private.controls(j.journal_id,l.journal_line_id)
  ||jsonb_build_object('fxRun',(select md5(to_jsonb(run)::text)from public.fx_revaluation_runs run where run_id=r.run_id));
 if before_controls is distinct from after_controls then raise exception using errcode='55000',message='La corrección alteraría otros datos contables; se canceló completa.';end if;
 delete from journal_location_correction_private.write_context where transaction_key=txid_current()and backend_pid=pg_backend_pid()and journal_line_id=l.journal_line_id;
 insert into journal_location_correction_private.history(journal_id,journal_line_id,subsidiary_id,old_location_id,new_location_id,requested_by,reason,actor,before_row,after_row,financial_controls)
 values(j.journal_id,l.journal_line_id,j.subsidiary_id,l.location_id,p_location_id,p_requested_by,btrim(p_reason),actor,to_jsonb(l),after_line,before_controls)returning correction_id into correction_key;
 perform public.record_system_event('JOURNAL_LINE_LOCATION_CORRECTION','journal-line','Corrección de ubicación en diferencial cambiario.','EXITOSA',jsonb_build_object(
  'correctionId',correction_key,'journalId',j.journal_id,'journalLineId',l.journal_line_id,'subsidiaryId',j.subsidiary_id,'fxRunId',r.run_id,
  'oldLocationId',l.location_id,'newLocationId',p_location_id,'requestedBy',p_requested_by,'actor',actor,'reason',btrim(p_reason),
  'before',to_jsonb(l),'after',after_line,'financialControls',before_controls));
 return jsonb_build_object('success',true,'unchanged',false,'correctionId',correction_key,'journalId',j.journal_id,'lineId',l.journal_line_id,'locationId',p_location_id);
end$$;
revoke all on function journal_location_correction_private.correct_fx_location(bigint,bigint,bigint,text,text,bigint,bigint)from public,anon,authenticated,service_role;
