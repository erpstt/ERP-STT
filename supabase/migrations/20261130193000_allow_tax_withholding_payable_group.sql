-- Permit retention payable accounts alongside ordinary tax payable accounts.
-- Existing asset, account level and inactivity requirements remain in place.
set local lock_timeout='5s';
do $fix$
declare definition text;
begin
 select pg_get_functiondef('public.validate_tax_type_level_four_accounts()'::regprocedure) into definition;
 if position('group_record.group_code=''215''' in definition)=0 then
  raise exception 'Tax account validation changed; review before applying';
 end if;
 definition:=replace(definition,'group_record.group_code=''215''','group_record.group_code in(''214'',''215'')');
 definition:=replace(definition,'La Cuenta Pasivo debe pertenecer al grupo Impuestos por Pagar.','La Cuenta Pasivo debe pertenecer a Impuestos por Pagar o Retenciones y Contribuciones por Pagar.');
 execute definition;
end $fix$;
notify pgrst,'reload schema';
