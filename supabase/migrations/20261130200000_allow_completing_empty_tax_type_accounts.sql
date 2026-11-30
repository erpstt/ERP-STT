-- Allow validated initial account assignment; keep used fiscal settings immutable.
set local lock_timeout='5s';
do $fix$
declare definition text; body text; old_guard text; new_guard text;
begin
 select prosrc,pg_get_functiondef(oid) into body,definition from pg_proc
 where oid='public.save_tax_catalog(text,jsonb,bigint)'::regprocedure;
 if md5(body)<>'6fc53edfbb2d0186ca497865f9efab32' then raise exception 'Reviewed fiscal save definition changed';end if;
 old_guard:='if key<>c.label and data->key is distinct from oldrow->key then';
 new_guard:='if key<>c.label and data->key is distinct from oldrow->key and not(p_catalog=''tax-types'' and key in(''asset_account_id'',''liability_account_id'') and oldrow->>key is null and data->>key is not null) then';
 if position(old_guard in definition)=0 then raise exception 'Fiscal immutability guard not found';end if;
 execute replace(definition,old_guard,new_guard);
end $fix$;
notify pgrst,'reload schema';
