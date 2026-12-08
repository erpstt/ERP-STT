set local lock_timeout='5s';

create function inventory_master_private.product_company_scope() returns bigint[]
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select coalesce(array_agg(s.subsidiary_id order by s.subsidiary_id),'{}'::bigint[])
  from public.subsidiaries s
  where s.is_active and exists (
    select 1 from public.user_subsidiaries m
    where m.subsidiary_id=s.subsidiary_id and m.user_id=public.app_user_id()
  );
$$;

create function inventory_master_private.product_companies(p_product_id bigint) returns bigint[]
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select coalesce(array_agg(ps.subsidiary_id order by ps.subsidiary_id),'{}'::bigint[])
  from public.product_subsidiaries ps join public.subsidiaries s using(subsidiary_id)
  where ps.product_id=p_product_id and ps.is_active and s.is_active;
$$;

create or replace function inventory_master_private.product(id bigint,w boolean default false) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
  select exists (
    select 1 from public.product_subsidiaries p
    where p.product_id=$1 and p.subsidiary_id=asset_posting_private.identity() and (not w or p.is_active)
  ) and (not w or not exists (
    select 1 from public.product_subsidiaries p
    where p.product_id=$1 and p.subsidiary_id<>asset_posting_private.identity() and p.is_active
  ));
$$;

alter function public.inventory_master_data(text) set schema inventory_master_private;
revoke all on function inventory_master_private.inventory_master_data(text) from public,anon,authenticated,service_role;

create function public.inventory_master_data(p_catalog text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare data jsonb:=inventory_master_private.inventory_master_data(p_catalog);
  sid bigint; scope bigint[]; may_edit boolean; rows jsonb; options jsonb;
begin
  if p_catalog is distinct from 'products' then return data;end if;
  sid:=asset_posting_private.identity();
  scope:=inventory_master_private.product_company_scope();
  may_edit:=inventory_master_private.allowed('products','edit');

  select coalesce(jsonb_agg(p.row||jsonb_build_object(
    'subsidiary_ids',array(select id from unnest(links.ids) id where id=any(scope)),
    '_master_editable',may_edit and links.ids<@scope,
    '_company_revision',md5(links.ids::text)
  ) order by p.ordinality),'[]'::jsonb)
  into rows
  from jsonb_array_elements(data->'rows') with ordinality as p(row,ordinality)
  cross join lateral (select inventory_master_private.product_companies((p.row->>'product_id')::bigint) ids) links
  where sid=any(links.ids);

  options:=(data->'options')||jsonb_build_object(
    'organization/subsidiaries',(
      select coalesce(jsonb_agg(jsonb_build_object('subsidiary_id',s.subsidiary_id,'name',s.name,'country_id',s.country_id)
                                order by s.name,s.subsidiary_id),'[]'::jsonb)
      from public.subsidiaries s where s.subsidiary_id=any(scope)
    ),
    'accounting/chart-accounts',(
      select coalesce(jsonb_agg(to_jsonb(a) order by a.account_number,a.account_id),'[]'::jsonb)
      from (
        select c.account_id,c.account_number,c.account_name,c.category,
          array_agg(s.subsidiary_id order by s.subsidiary_id) as subsidiary_ids
        from public.chart_accounts c join public.account_subsidiaries s using(account_id)
        where s.subsidiary_id=any(scope) and s.is_active and not c.is_inactive and c.accepts_entries
          and c.category in ('Ingreso','Costo','Gasto')
        group by c.account_id,c.account_number,c.account_name,c.category
      ) a
    )
  );
  return jsonb_build_object('rows',rows,'options',options);
end $$;

create function inventory_master_private.save_product(p_payload jsonb,p_id bigint) returns jsonb
language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare
  sid bigint; scope bigint[]; selected bigint[]; previous bigint[];
  fields text[]; key text; columns text; values_sql text; changes text;
  old public.products; product public.products; required_account bigint; valid_categories text[];
  account_companies bigint[];
begin
  if not inventory_master_private.allowed('products',case when p_id is null then 'create' else 'edit' end) then
    raise exception using errcode='42501',message='Sin permiso para mantener productos.';
  end if;
  sid:=asset_posting_private.identity();
  select c.fields into fields from inventory_master_private.catalog('products') c;
  if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload)>32000
     or exists(select 1 from jsonb_object_keys(p_payload) k where not k=any(fields||array['subsidiary_ids','_company_revision'])) then
    raise exception using errcode='22023',message='Campos de producto no permitidos.';
  end if;
  selected:=asset_posting_private.ids(p_payload->'subsidiary_ids');

  -- Share the lock with the existing inventory master writers.
  perform pg_advisory_xact_lock(793102,1);
  scope:=inventory_master_private.product_company_scope();
  if not(selected<@scope) then
    raise exception using errcode='42501',message='Hay empresas sin autorización en la selección.';
  end if;
  previous:='{}'::bigint[];
  if p_id is not null then
    select p.* into old from public.products p where p.product_id=p_id for update;
    previous:=inventory_master_private.product_companies(p_id);
    if old.product_id is null or not(sid=any(previous)) or not(previous<@scope) then
      raise exception using errcode='42501',message='No tiene acceso a todas las empresas habilitadas para el producto.';
    end if;
    if selected<>previous and p_payload->>'_company_revision' is distinct from md5(previous::text) then
      raise exception using errcode='55000',message='La asignación cambió desde que abrió el producto.',hint='product_company_revision';
    end if;
    foreach key in array array['item_type_id','uom_id'] loop
      if p_payload?key and p_payload->key is distinct from to_jsonb(old)->key then
        raise exception using errcode='55000',message='El tipo y la unidad de medida del producto son inmutables.';
      end if;
    end loop;
  end if;

  product:=jsonb_populate_record(old,p_payload);
  if nullif(btrim(product.display_name),'') is null or product.product_usage is null
     or product.product_usage not in ('Compra','Venta','Ambas') then
    raise exception using errcode='22023',message='Complete el nombre y el uso del producto.';
  end if;
  foreach key in array array['purchase_cost','sales_price'] loop
    if p_payload->>key is not null and (not asset_posting_private.finite((p_payload->>key)::numeric) or (p_payload->>key)::numeric<0) then
      raise exception using errcode='22023',message='Los importes del producto deben ser finitos y no negativos.';
    end if;
  end loop;

  foreach key in array array['sales_account_id','purchase_account_id'] loop
    required_account:=(to_jsonb(product)->>key)::bigint;
    valid_categories:=case when key='sales_account_id' then array['Ingreso'] else array['Costo','Gasto'] end;
    if required_account is null then
      if product.product_usage in ('Ambas',case when key='sales_account_id' then 'Venta' else 'Compra' end) then
        raise exception using errcode='22023',message='Falta la cuenta contable para el uso del producto.';
      end if;
      continue;
    end if;
    -- Validate every new assignment and any company affected by a changed posting account or use.
    account_companies:=case when p_id is null or to_jsonb(old)->>key is distinct from required_account::text
                                  or old.product_usage is distinct from product.product_usage then selected
                            else array(select id from unnest(selected) id where not(id=any(previous))) end;
    if exists (
      select 1 from unnest(account_companies) company_id
      where not exists (
        select 1 from public.chart_accounts c join public.account_subsidiaries s using(account_id)
        where c.account_id=required_account and s.subsidiary_id=company_id and s.is_active
          and c.accepts_entries and not c.is_inactive and c.category=any(valid_categories)
      )
    ) then
      raise exception using errcode='22023',message='La cuenta contable no está habilitada en todas las empresas seleccionadas.',
        hint=case when key='sales_account_id' then 'product_sales_account_scope' else 'product_purchase_account_scope' end;
    end if;
  end loop;

  select string_agg(format('%I',k),','),string_agg(format('v.%I',k),','),string_agg(format('%I=v.%I',k,k),',')
  into columns,values_sql,changes from unnest(fields) k where p_payload?k;
  if p_id is null then
    execute format('insert into public.products (%s) select %s from jsonb_populate_record(null::public.products,$1) v returning *',columns,values_sql)
      into product using p_payload;
  elsif changes is not null then
    execute format('update public.products p set %s from jsonb_populate_record(null::public.products,$1) v where p.product_id=$2 returning p.*',changes)
      into product using p_payload,p_id;
  end if;

  update public.product_subsidiaries ps set is_active=false
  where ps.product_id=product.product_id and ps.is_active and ps.subsidiary_id=any(previous)
    and not(ps.subsidiary_id=any(selected));
  insert into public.product_subsidiaries(product_id,subsidiary_id,is_active)
  select product.product_id,id,true from unnest(selected) id where not(id=any(previous))
  on conflict(product_id,subsidiary_id) do update set is_active=true;
  return to_jsonb(product)||jsonb_build_object('subsidiary_ids',selected,'_company_revision',md5(selected::text));
end $$;

create or replace function public.save_inventory_master(p_catalog text,p_payload jsonb,p_id bigint default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if p_catalog='products' then return inventory_master_private.save_product(p_payload,p_id);end if;
  if p_catalog='locations' then
    raise exception using errcode='42501',message='Mantenga ubicaciones desde el catálogo organizativo protegido.';
  end if;
  return inventory_master_private.save_inventory_master(p_catalog,p_payload,p_id);
end $$;

revoke all on function inventory_master_private.product_company_scope(),inventory_master_private.product_companies(bigint),
  inventory_master_private.save_product(jsonb,bigint) from public,anon,authenticated,service_role;
revoke all on function public.inventory_master_data(text),public.save_inventory_master(text,jsonb,bigint) from public,anon,authenticated,service_role;
grant execute on function public.inventory_master_data(text),public.save_inventory_master(text,jsonb,bigint) to authenticated;

-- Entry lists use enabled companies. Historical documents keep their product labels.
do $$
declare target regprocedure; definition text; updated text;
begin
  for target in
    select oid::regprocedure from pg_proc where oid in (
      to_regprocedure('public.sales_invoice_context(bigint,text)'),
      to_regprocedure('public.sales_note_context(text,bigint,text,bigint)')
    )
  loop
    definition:=pg_get_functiondef(target);
    updated:=replace(definition,
      'ps.product_id=p.product_id and ps.subsidiary_id=sid) and (not isview',
      'ps.product_id=p.product_id and ps.subsidiary_id=sid and (isview or ps.is_active)) and (not isview');
    if updated=definition then raise exception 'Unexpected product selection in %',target;end if;
    execute updated;
  end loop;
end $$;

notify pgrst,'reload schema';
