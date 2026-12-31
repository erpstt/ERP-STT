-- Production guards captured read-only before the correction migration.
CREATE OR REPLACE FUNCTION public.pr_protect_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare protected boolean;begin
 if tg_table_name='supplier_payment' then select exists(select 1 from solicitudes_pago where payment_id=old.payment_id and estado='APLICADO') into protected;
 elsif tg_table_name='bank_check' then select exists(select 1 from solicitudes_pago where check_id=old.check_id and estado='APLICADO') into protected;
 elsif tg_table_name='journal' then select exists(select 1 from solicitudes_pago where journal_id=old.journal_id and estado='APLICADO') into protected;
 else select exists(select 1 from solicitudes_pago where journal_id in(new.journal_id,old.journal_id) and estado='APLICADO') into protected;end if;
 if protected then raise exception 'El pago pertenece a una solicitud aplicada y no puede modificarse desde este editor.';end if;
 return case when tg_op='DELETE' then old else new end;end$function$;
CREATE OR REPLACE FUNCTION public.sync_journal_gl_impacts_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ begin if current_setting('nexo.defer_journal_gl_sync',true)='on' or coalesce(current_setting('app.opening_balance_internal',true),'')='1' then return coalesce(new,old); end if; perform public.sync_journal_gl_impacts(coalesce(new.journal_id,old.journal_id)); return coalesce(new,old); end $function$;
