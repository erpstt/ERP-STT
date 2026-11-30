alter table public.suppliers add column payment_account_type text, add column secondary_payment_account_type text;
alter table public.suppliers add constraint suppliers_payment_account_type_valid check(payment_account_type in('Ahorros','Corriente')), add constraint suppliers_secondary_payment_account_type_valid check(secondary_payment_account_type in('Ahorros','Corriente'));
do $fix$ declare definition text;begin
 select pg_get_functiondef('entity_master_private.meta(text)'::regprocedure) into definition;
 if position('''secondary_payment_currency_id''' in definition)=0 then raise exception 'Supplier metadata changed';end if;
 definition:=replace(definition,'''secondary_payment_currency_id''','''secondary_payment_currency_id'',''payment_account_type'',''secondary_payment_account_type''');
 execute definition;
end $fix$;
notify pgrst,'reload schema';
