-- Costa Rica, comprobantes electrónicos v4.4, notas 8 y 8.1.
-- https://www.hacienda.go.cr/docs/ANEXOS_Y_ESTRUCTURAS_V4.4.pdf#page=71
create or replace function gentia_fe_cr.tax_equivalence(p_tax_id bigint, p_saved jsonb)
returns jsonb
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  with tariff as (
    select case
      when tax.tax_treatment = 'Exento' and tax.rate_percentage = 0 then '10'
      when tax.tax_treatment = 'No sujeto' and tax.rate_percentage = 0 and not tax.is_purchase_creditable then '11'
      when tax.tax_treatment = 'Tasa cero' and tax.rate_percentage = 0 and tax.is_purchase_creditable then '01'
      when tax.tax_treatment = 'Gravado' then case tax.rate_percentage
        when 0.5 then '09'
        when 1 then '02'
        when 2 then '03'
        when 4 then '04'
        when 13 then '08'
      end
    end as code
    from public.tax_codes tax
    join public.tax_types tax_type using (tax_type_id)
    join public.countries country on country.country_id = tax.country_id
    where tax.tax_code_id = p_tax_id
      and country.country_code_iso2 = 'CR'
      and tax_type.country_id = tax.country_id
      and tax_type.is_indirect_tax
      and tax_type.type_name in ('Impuesto sobre el Valor Agregado (IVA)', 'IVA')
      and not tax.is_withholding
      and not tax.is_import_tax
  ), saved as (
    select jsonb_strip_nulls(jsonb_build_object(
      'codigo', nullif(btrim(p_saved->>'codigo'), ''),
      'codigoTarifa', nullif(btrim(p_saved->>'codigoTarifa'), '')
    )) as data
  )
  select case
    when tariff.code is null or saved.data->>'codigo' <> '01' then nullif(saved.data, '{}'::jsonb)
    else jsonb_build_object('codigo', '01', 'codigoTarifa', tariff.code) || saved.data
  end
  from saved left join tariff on true;
$$;

revoke all on function gentia_fe_cr.tax_equivalence(bigint, jsonb) from public, anon, authenticated, service_role;

-- Preserve the deployed session, subsidiary and authorization checks on both paths.
do $$
declare
  definition text := pg_get_functiondef('public.gentia_fe_cr_context(text,text,bigint,jsonb)'::regprocedure);
  original_profile constant text := $match$jsonb_build_object('data',coalesce(f.data,'{}'))$match$;
  original_line constant text := $match$'producto',fp.data,'impuesto',ft.data)$match$;
  updated_profile constant text := $replacement$jsonb_build_object('data',coalesce(
    case when p_kind='tax' then gentia_fe_cr.tax_equivalence(e.id,f.data) else f.data end,'{}'))$replacement$;
  updated_line constant text := $replacement$'producto',fp.data,'impuesto',gentia_fe_cr.tax_equivalence(l.tax_code_id,ft.data))$replacement$;
begin
  if position(updated_profile in definition) > 0 and position(updated_line in definition) > 0 then
    return;
  end if;
  if length(definition) - length(replace(definition, original_profile, '')) <> length(original_profile)
    or length(definition) - length(replace(definition, original_line, '')) <> length(original_line) then
    raise exception 'La función fiscal no tiene la estructura esperada para aplicar las equivalencias.';
  end if;

  execute replace(replace(definition, original_profile, updated_profile), original_line, updated_line);
end $$;
