alter table public.travel_application add column note text check(char_length(note)<=2000);

create function supplier_payment_private.travel_validate_department(p jsonb)returns void
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
declare kind text:=nullif(p->>'department_type','');dep bigint:=nullif(p->>'department_id','')::bigint;
begin
 if kind is not null and kind not in('Cliente','Interno')then raise exception using errcode='22023',message='Seleccione Cliente, Interno o todos los tipos de departamento.';end if;
 if kind is not null and dep is not null and not exists(select 1 from public.departments d where d.department_id=dep and d.type=kind)then raise exception using errcode='22023',message='El departamento no corresponde al tipo seleccionado.';end if;
end$$;
revoke all on function supplier_payment_private.travel_validate_department(jsonb)from public,anon,authenticated,service_role;

do $patch$
declare item record;source text;definition text;needle text;replacement text;
begin
 for item in select * from(values
 ('public.travel_application_options()','c193840887ce2755df924552fe82bc91'),
 ('public.travel_application_invoices(jsonb)','e2eb5df3c7f861332926c0db890e766b'),
 ('public.save_travel_application(jsonb)','3a9fef876373e260b56b788d3df487cf')
 )v(signature,body_md5)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=to_regprocedure(item.signature);
  if md5(source)is distinct from item.body_md5 then raise exception 'Travel definition changed: %',item.signature;end if;
  if item.signature='public.travel_application_options()'then
   needle:='''id'',d.department_id,''name'',d.name';replacement:=needle||',''type'',d.type';
  elsif item.signature='public.travel_application_invoices(jsonb)'then
   needle:=' if nullif(p->>''currency_id'','''') is null then';
   if position(needle in definition)=0 then raise exception 'Invoice validation target missing';end if;
   definition:=replace(definition,needle,' perform supplier_payment_private.travel_validate_department(p);'||E'\n'||needle);
   needle:='and(dep is null or exists(select 1 from public.supplier_invoice_line l where l.invoice_id=i.invoice_id and l.department_id=dep and(cc is null or l.cost_center_id=cc)))';
   replacement:=$sql$and((dep is null and nullif(p->>'department_type','')is null)or exists(select 1 from public.supplier_invoice_line l join public.departments d on d.department_id=l.department_id where l.invoice_id=i.invoice_id and(dep is null or l.department_id=dep)and(cc is null or l.cost_center_id=cc)and(nullif(p->>'department_type','')is null or d.type=p->>'department_type')))$sql$;
  else
   needle:=' perform pg_advisory_xact_lock';
   if position(needle in definition)=0 then raise exception 'Save validation target missing';end if;
   definition:=replace(definition,needle,$sql$ perform supplier_payment_private.travel_validate_department(p);
 if p?'note' and jsonb_typeof(p->'note')not in('string','null')then raise exception using errcode='22023',message='La nota debe ser texto.';end if;
 if char_length(btrim(p->>'note'))>2000 then raise exception using errcode='22023',message='La nota admite hasta 2000 caracteres.';end if;
 perform pg_advisory_xact_lock$sql$);
   definition:=replace(definition,'cost_center_id,request_payload,invoice_type,created_by)','cost_center_id,note,request_payload,invoice_type,created_by)');
   definition:=replace(definition,'dep,cc,p,nullif(p->>''invoice_type'','''')','dep,cc,nullif(btrim(p->>''note''),''''),p,nullif(p->>''invoice_type'','''')');
   definition:=replace(definition,'''Aplicación de viáticos #''||aid',$sql$('Aplicación de viáticos #'||aid||case when nullif(btrim(p->>'note'),'')is null then ''else ' · '||btrim(p->>'note')end)$sql$);
   needle:='if nullif(p->>''department_id'','''')is not null and not exists(select 1 from public.supplier_invoice_line l where l.invoice_id=i.invoice_id and l.department_id=dep and(cc is null or l.cost_center_id=cc))then';
   replacement:=$sql$if(nullif(p->>'department_id','')is not null or nullif(p->>'department_type','')is not null)and not exists(select 1 from public.supplier_invoice_line l join public.departments d on d.department_id=l.department_id where l.invoice_id=i.invoice_id and(nullif(p->>'department_id','')is null or l.department_id=(p->>'department_id')::bigint)and(cc is null or l.cost_center_id=cc)and(nullif(p->>'department_type','')is null or d.type=p->>'department_type'))then$sql$;
  end if;
  if position(needle in definition)=0 then raise exception 'Travel patch target missing: %',item.signature;end if;
  execute replace(definition,needle,replacement);
 end loop;
end $patch$;
notify pgrst,'reload schema';
