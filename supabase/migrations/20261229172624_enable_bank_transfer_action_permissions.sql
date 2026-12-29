-- The original action-availability migration deliberately disabled transfer
-- editing/voiding before those writers existed. The writers now enforce the
-- real permissions and locked accounting guards; expose matching UI metadata.
set local lock_timeout='5s';
do $$declare definition text;patched text;
begin
 definition:=pg_get_functiondef('public.bank_transfer_options()'::regprocedure);
 patched:=replace(definition,'''canEdit'',false,''canDelete'',false',
  '''canEdit'',public.security_resource_allowed(''banking:bank-transfers'',''edit''),''canDelete'',public.security_resource_allowed(''banking:bank-transfers'',''delete'')');
 if definition=patched then raise exception 'Unexpected legacy transfer availability metadata';end if;
 execute patched;
end$$;
notify pgrst,'reload schema';
