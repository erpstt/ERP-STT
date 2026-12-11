set local lock_timeout='5s';
-- Masters retain a legacy subsidiary_id alongside their many-company links.
-- Qualify the link column instead of asking USING to choose between both.
do $$declare definition text;begin
 definition:=pg_get_functiondef('public.professional_services_options()'::regprocedure);
 if array_length(string_to_array(definition,'join public.department_subsidiaries s using(department_id)join allowed a using(subsidiary_id)'),1)<>2
 or array_length(string_to_array(definition,'join public.location_subsidiaries s using(location_id)join allowed a using(subsidiary_id)'),1)<>2 then raise exception 'Professional services options definition changed';end if;
 definition:=replace(definition,'join public.department_subsidiaries s using(department_id)join allowed a using(subsidiary_id)',
  'join public.department_subsidiaries s using(department_id)join allowed a on a.subsidiary_id=s.subsidiary_id');
 definition:=replace(definition,'join public.location_subsidiaries s using(location_id)join allowed a using(subsidiary_id)',
  'join public.location_subsidiaries s using(location_id)join allowed a on a.subsidiary_id=s.subsidiary_id');
 execute definition;
end $$;
notify pgrst,'reload schema';
