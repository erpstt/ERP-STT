import {readFile} from 'node:fs/promises';
import {setupSessionBoundarySecurity,hash,authId,authSession} from './setup-session-boundary-security.mjs';
import {functionsIn} from './setup-audit-raw-security.mjs';

export const migration='20261104050827_secure_global_financial_master_access.sql';
export {hash,authId,authSession};
export const financialMasterResources=[
 {table:'account_group',key:'accounting:account-groups',id:'group_id'},
 {table:'banks',key:'banking:banks',id:'bank_id'},
 {table:'payment_methods',key:'configuration:payment-methods',id:'payment_method_id'},
 {table:'payment_terms',key:'configuration:payment-terms',id:'term_id'}
];
const source=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const quote=name=>'"'+name.replaceAll('"','""')+'"';
// Current production context code, paired with the real A02 device boundary.
const capturedContextFunctions=["CREATE OR REPLACE FUNCTION public.active_subsidiary_id_without_report_context()\n RETURNS bigint\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$select subsidiary_id from public.user_company_sessions where session_id=public.app_session_id() and user_id=public.app_user_id() limit 1$function$\n","CREATE OR REPLACE FUNCTION public.app_active_role_id()\n RETURNS bigint\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  select selected.role_id\n  from public.user_role_sessions selected\n  join public.users account on account.user_id=selected.user_id and account.is_active\n  join public.user_roles membership\n    on membership.user_id=selected.user_id\n   and membership.role_id=selected.role_id\n  where selected.session_id=public.app_session_id()\n    and selected.user_id=public.app_user_id()\n  limit 1\n$function$\n","CREATE OR REPLACE FUNCTION public.app_is_admin()\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\n  select exists(\n    select 1 from public.roles r\n    where r.role_id=public.app_active_role_id()\n      and lower(r.role_name) in('administrador','administrator','admin')\n  )\n$function$\n"];

// Schema code captured for these four masters only. It contains no business
// rows, credentials, project IDs or runtime dependency on local-tool artifacts.
// Keep the original NOT VALID constraints and the actual trigger definitions.

const capturedMasters=[
  {
    "name": "account_group",
    "columns": [
      {
        "name": "group_id",
        "type": "bigint",
        "default": null,
        "identity": "a",
        "not_null": true
      },
      {
        "name": "group_code",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "group_name",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "category",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "level",
        "type": "integer",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "parent_id",
        "type": "bigint",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "nature",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "financial_statement",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "full_ifrs_only",
        "type": "boolean",
        "default": "false",
        "identity": "",
        "not_null": true
      },
      {
        "name": "pending_fx_revaluation",
        "type": "boolean",
        "default": "false",
        "identity": "",
        "not_null": true
      },
      {
        "name": "is_inactive",
        "type": "boolean",
        "default": "false",
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "created_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      }
    ],
    "constraints": [
      {
        "name": "account_group_category_allowed",
        "definition": "CHECK (category = ANY (ARRAY['Activo'::text, 'Pasivo'::text, 'Patrimonio'::text, 'Ingreso'::text, 'Costo'::text, 'Gasto'::text])) NOT VALID",
        "validated": false
      },
      {
        "name": "account_group_fx_revaluation_scope",
        "definition": "CHECK (NOT pending_fx_revaluation OR (category = ANY (ARRAY['Activo'::text, 'Pasivo'::text])))",
        "validated": true
      },
      {
        "name": "account_group_group_code_key",
        "definition": "UNIQUE (group_code)",
        "validated": true
      },
      {
        "name": "account_group_nature_allowed",
        "definition": "CHECK (nature = ANY (ARRAY['Deudora'::text, 'Acreedora'::text])) NOT VALID",
        "validated": false
      },
      {
        "name": "account_group_parent_id_fkey",
        "definition": "FOREIGN KEY (parent_id) REFERENCES account_group(group_id) ON DELETE SET NULL",
        "validated": true
      },
      {
        "name": "account_group_pkey",
        "definition": "PRIMARY KEY (group_id)",
        "validated": true
      },
      {
        "name": "account_group_statement_allowed",
        "definition": "CHECK (financial_statement = ANY (ARRAY['Balance General'::text, 'Estado de Resultados'::text])) NOT VALID",
        "validated": false
      },
      {
        "name": "actor_audit_types",
        "definition": "CHECK ((actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[])) AND (updated_actor_type IS NULL OR (updated_actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[]))))",
        "validated": true
      }
    ],
    "indexes": [
      {
        "name": "account_group_parent_idx",
        "definition": "CREATE INDEX account_group_parent_idx ON public.account_group USING btree (parent_id)"
      }
    ],
    "triggers": [
      {
        "name": "account_group_cascade_fx",
        "definition": "CREATE TRIGGER account_group_cascade_fx AFTER UPDATE OF pending_fx_revaluation ON account_group FOR EACH ROW EXECUTE FUNCTION cascade_account_fx_flag()"
      },
      {
        "name": "account_group_inactive_cascade",
        "definition": "CREATE TRIGGER account_group_inactive_cascade AFTER UPDATE OF is_inactive ON account_group FOR EACH ROW EXECUTE FUNCTION cascade_inactive_account_group()"
      },
      {
        "name": "actor_no_truncate",
        "definition": "CREATE TRIGGER actor_no_truncate BEFORE TRUNCATE ON account_group FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_truncate()"
      },
      {
        "name": "central_row_audit",
        "definition": "CREATE TRIGGER central_row_audit AFTER INSERT OR DELETE OR UPDATE ON account_group FOR EACH ROW EXECUTE FUNCTION capture_row_audit()"
      },
      {
        "name": "zzzz_actor_stamp",
        "definition": "CREATE TRIGGER zzzz_actor_stamp BEFORE INSERT OR UPDATE ON account_group FOR EACH ROW EXECUTE FUNCTION stamp_actor_audit()"
      }
    ]
  },
  {
    "name": "banks",
    "columns": [
      {
        "name": "bank_id",
        "type": "bigint",
        "default": null,
        "identity": "a",
        "not_null": true
      },
      {
        "name": "bank_code",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "bank_name",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "country_id",
        "type": "bigint",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "created_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      }
    ],
    "constraints": [
      {
        "name": "actor_audit_types",
        "definition": "CHECK ((actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[])) AND (updated_actor_type IS NULL OR (updated_actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[]))))",
        "validated": true
      },
      {
        "name": "banks_bank_code_country_id_key",
        "definition": "UNIQUE (bank_code, country_id)",
        "validated": true
      },
      {
        "name": "banks_country_id_fkey",
        "definition": "FOREIGN KEY (country_id) REFERENCES countries(country_id)",
        "validated": true
      },
      {
        "name": "banks_pkey",
        "definition": "PRIMARY KEY (bank_id)",
        "validated": true
      }
    ],
    "indexes": [],
    "triggers": [
      {
        "name": "actor_no_truncate",
        "definition": "CREATE TRIGGER actor_no_truncate BEFORE TRUNCATE ON banks FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_truncate()"
      },
      {
        "name": "central_row_audit",
        "definition": "CREATE TRIGGER central_row_audit AFTER INSERT OR DELETE OR UPDATE ON banks FOR EACH ROW EXECUTE FUNCTION capture_row_audit()"
      },
      {
        "name": "zzzz_actor_stamp",
        "definition": "CREATE TRIGGER zzzz_actor_stamp BEFORE INSERT OR UPDATE ON banks FOR EACH ROW EXECUTE FUNCTION stamp_actor_audit()"
      }
    ]
  },
  {
    "name": "payment_methods",
    "columns": [
      {
        "name": "payment_method_id",
        "type": "bigint",
        "default": null,
        "identity": "a",
        "not_null": true
      },
      {
        "name": "method_name",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "method_code",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "category",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "requires_bank_account",
        "type": "boolean",
        "default": "false",
        "identity": "",
        "not_null": true
      },
      {
        "name": "description",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "created_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      }
    ],
    "constraints": [
      {
        "name": "actor_audit_types",
        "definition": "CHECK ((actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[])) AND (updated_actor_type IS NULL OR (updated_actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[]))))",
        "validated": true
      },
      {
        "name": "payment_methods_method_name_key",
        "definition": "UNIQUE (method_name)",
        "validated": true
      },
      {
        "name": "payment_methods_pkey",
        "definition": "PRIMARY KEY (payment_method_id)",
        "validated": true
      }
    ],
    "indexes": [],
    "triggers": [
      {
        "name": "actor_no_truncate",
        "definition": "CREATE TRIGGER actor_no_truncate BEFORE TRUNCATE ON payment_methods FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_truncate()"
      },
      {
        "name": "central_row_audit",
        "definition": "CREATE TRIGGER central_row_audit AFTER INSERT OR DELETE OR UPDATE ON payment_methods FOR EACH ROW EXECUTE FUNCTION capture_row_audit()"
      },
      {
        "name": "zzzz_actor_stamp",
        "definition": "CREATE TRIGGER zzzz_actor_stamp BEFORE INSERT OR UPDATE ON payment_methods FOR EACH ROW EXECUTE FUNCTION stamp_actor_audit()"
      }
    ]
  },
  {
    "name": "payment_terms",
    "columns": [
      {
        "name": "term_id",
        "type": "bigint",
        "default": null,
        "identity": "a",
        "not_null": true
      },
      {
        "name": "term_name",
        "type": "text",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "days_due",
        "type": "integer",
        "default": "0",
        "identity": "",
        "not_null": true
      },
      {
        "name": "discount_days",
        "type": "integer",
        "default": "0",
        "identity": "",
        "not_null": true
      },
      {
        "name": "discount_percentage",
        "type": "numeric(7,4)",
        "default": "0",
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "created_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "created_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": true
      },
      {
        "name": "execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_id",
        "type": "character varying(36)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_email",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_by_name",
        "type": "character varying(150)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_type",
        "type": "character varying(30)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_actor_source",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      },
      {
        "name": "updated_execution_context_id",
        "type": "character varying(100)",
        "default": null,
        "identity": "",
        "not_null": false
      }
    ],
    "constraints": [
      {
        "name": "actor_audit_types",
        "definition": "CHECK ((actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[])) AND (updated_actor_type IS NULL OR (updated_actor_type::text = ANY (ARRAY['HUMAN'::character varying, 'AI_AGENT'::character varying, 'SYSTEM_JOB'::character varying, 'EXTERNAL_API'::character varying]::text[]))))",
        "validated": true
      },
      {
        "name": "payment_terms_days_due_check",
        "definition": "CHECK (days_due >= 0)",
        "validated": true
      },
      {
        "name": "payment_terms_discount_days_check",
        "definition": "CHECK (discount_days >= 0)",
        "validated": true
      },
      {
        "name": "payment_terms_discount_percentage_check",
        "definition": "CHECK (discount_percentage >= 0::numeric AND discount_percentage <= 100::numeric)",
        "validated": true
      },
      {
        "name": "payment_terms_pkey",
        "definition": "PRIMARY KEY (term_id)",
        "validated": true
      },
      {
        "name": "payment_terms_term_name_key",
        "definition": "UNIQUE (term_name)",
        "validated": true
      }
    ],
    "indexes": [],
    "triggers": [
      {
        "name": "actor_no_truncate",
        "definition": "CREATE TRIGGER actor_no_truncate BEFORE TRUNCATE ON payment_terms FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_truncate()"
      },
      {
        "name": "central_row_audit",
        "definition": "CREATE TRIGGER central_row_audit AFTER INSERT OR DELETE OR UPDATE ON payment_terms FOR EACH ROW EXECUTE FUNCTION capture_row_audit()"
      },
      {
        "name": "zzzz_actor_stamp",
        "definition": "CREATE TRIGGER zzzz_actor_stamp BEFORE INSERT OR UPDATE ON payment_terms FOR EACH ROW EXECUTE FUNCTION stamp_actor_audit()"
      }
    ]
  }
];

// Exact captured function bodies include current A06 authorization and actor stamps.
const capturedFunctions=[
  "CREATE OR REPLACE FUNCTION public.cascade_account_fx_flag()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\r\nbegin\r\n  update public.chart_accounts set pending_fx_revaluation=new.pending_fx_revaluation and coalesce(category in ('Activo','Pasivo'),false)\r\n  where account_group_id=new.group_id and pending_fx_revaluation is distinct from (new.pending_fx_revaluation and coalesce(category in ('Activo','Pasivo'),false));\r\n  return new;\r\nend$function$\n",
  "CREATE OR REPLACE FUNCTION public.cascade_inactive_account_group()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nbegin\n  if new.is_inactive and not old.is_inactive then\n    with recursive group_tree as (\n      select new.group_id\n      union all\n      select child.group_id\n      from public.account_group child\n      join group_tree parent on child.parent_id = parent.group_id\n    )\n    update public.chart_accounts\n       set is_inactive = true\n     where account_group_id in (select group_id from group_tree)\n       and not is_inactive;\n\n    with recursive group_tree as (\n      select new.group_id\n      union all\n      select child.group_id\n      from public.account_group child\n      join group_tree parent on child.parent_id = parent.group_id\n    )\n    update public.account_group\n       set is_inactive = true\n     where group_id in (select group_id from group_tree)\n       and group_id <> new.group_id\n       and not is_inactive;\n  end if;\n  return new;\nend;\n$function$\n",
  "CREATE OR REPLACE FUNCTION public.reject_audit_truncate()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$begin raise exception 'TRUNCATE no permite auditoría por registro. Utilice DELETE.'; end$function$\n",
  "CREATE OR REPLACE FUNCTION public.capture_row_audit()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\ndeclare\n  before_row jsonb:=case when tg_op in('UPDATE','DELETE') then to_jsonb(old) end;\n  after_row jsonb:=case when tg_op in('INSERT','UPDATE') then to_jsonb(new) end;\n  row_data jsonb:=coalesce(after_row,before_row);\n  actor bigint:=public.app_user_id();\n  audit_id bigint;\n  entity_key text;\n  numeric_id bigint;\n  field record;\n  action_name text:=case tg_op when 'INSERT' then 'CREACION' when 'UPDATE' then 'MODIFICACION' else 'ELIMINACION' end;\nbegin\n  entity_key:=public.audit_primary_key(tg_relid,row_data);\n  begin\n    numeric_id:=split_part(split_part(entity_key,'=',2),',',1)::bigint;\n  exception when others then\n    numeric_id:=null;\n  end;\n\n  insert into public.audit_log(\n    user_id,action,module,entity_type,entity_id,entity_key,description,\n    result,ip_address,session_id\n  ) values(\n    actor,action_name,tg_table_schema,tg_table_name,numeric_id,entity_key,\n    format('%s sobre %I.%I (%s)',action_name,tg_table_schema,tg_table_name,coalesce(entity_key,'sin clave primaria')),\n    'EXITOSA',public.audit_request_ip(),public.app_session_id()\n  ) returning log_id into audit_id;\n\n  if tg_op='UPDATE' then\n    for field in\n      select old_item.key,old_item.value old_value,new_item.value new_value\n      from jsonb_each(before_row) old_item\n      join jsonb_each(after_row) new_item using(key)\n      where old_item.value is distinct from new_item.value\n    loop\n      insert into public.change_log(\n        audit_log_id,field_name,old_value,new_value,change_type\n      ) values(\n        audit_id,\n        field.key,\n        case\n          when public.audit_field_is_sensitive(field.key) then '[REDACTADO]'\n          else public.audit_redact_jsonb(field.old_value)#>>'{}'\n        end,\n        case\n          when public.audit_field_is_sensitive(field.key) then '[REDACTADO]'\n          else public.audit_redact_jsonb(field.new_value)#>>'{}'\n        end,\n        'MODIFICACION'\n      );\n    end loop;\n  elsif tg_op='DELETE' then\n    insert into public.deleted_records(\n      original_table_name,original_record_id,deleted_by_user_id,\n      record_data_json,module,audit_log_id\n    ) values(\n      tg_table_name,coalesce(numeric_id,0),actor,\n      public.audit_redact_jsonb(before_row)::text,tg_table_schema,audit_id\n    );\n  end if;\n\n  if actor is not null then\n    insert into public.activity_log(user_id,activity_type,path_accessed)\n    values(\n      actor,action_name,\n      format('%I.%I/%s',tg_table_schema,tg_table_name,coalesce(entity_key,''))\n    );\n  end if;\n\n  if tg_op='DELETE' then return old; else return new; end if;\nend;\n$function$\n",
  "CREATE OR REPLACE FUNCTION public.stamp_actor_audit()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'pg_catalog', 'public'\nAS $function$\r\ndeclare actor jsonb:=public.resolve_audit_actor(); k text; before_data jsonb; after_data jsonb;\r\nbegin\r\n if tg_op='INSERT' then\r\n   new.created_by_id:=actor->>'id'; new.created_by_email:=actor->>'email'; new.created_by_name:=actor->>'name';\r\n   new.actor_type:=actor->>'type'; new.actor_source:=actor->>'source'; new.execution_context_id:=actor->>'trace';\r\n   new.updated_by_id:=null; new.updated_by_email:=null; new.updated_by_name:=null;\r\n   new.updated_actor_type:=null; new.updated_actor_source:=null; new.updated_execution_context_id:=null;\r\n else\r\n   before_data:=to_jsonb(old); after_data:=to_jsonb(new);\r\n   foreach k in array array['created_by_id','created_by_email','created_by_name','actor_type','actor_source','execution_context_id'] loop\r\n     if before_data->k is distinct from after_data->k then raise exception 'El campo de creación % es inmutable.',k; end if;\r\n   end loop;\r\n   new.updated_by_id:=actor->>'id'; new.updated_by_email:=actor->>'email'; new.updated_by_name:=actor->>'name';\r\n   new.updated_actor_type:=actor->>'type'; new.updated_actor_source:=actor->>'source'; new.updated_execution_context_id:=actor->>'trace';\r\n end if;\r\n return new;\r\nend $function$\n",
  "CREATE OR REPLACE FUNCTION public.assign_chart_account_number()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\ndeclare group_code_value text; next_suffix bigint;\nbegin\n  perform pg_advisory_xact_lock(new.account_group_id);\n  select group_code into group_code_value from public.account_group where group_id=new.account_group_id;\n  if group_code_value is null then raise exception 'El grupo de cuentas seleccionado no existe.'; end if;\n  select coalesce(max(substring(account_number from length(group_code_value)+1)::bigint),0)+1 into next_suffix\n  from public.chart_accounts\n  where account_group_id=new.account_group_id and account_number ~ ('^'||group_code_value||'[0-9]+$');\n  new.account_number:=group_code_value||lpad(next_suffix::text,greatest(3,length(next_suffix::text)),'0');\n  return new;\nend;$function$\n",
  "CREATE OR REPLACE FUNCTION public.inherit_account_fx_flag()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\r\ndeclare enabled boolean;\r\nbegin\r\n  select pending_fx_revaluation into enabled from public.account_group where group_id=new.account_group_id for share;\r\n  new.pending_fx_revaluation:=coalesce(enabled,false) and coalesce(new.category in ('Activo','Pasivo'),false);\r\n  return new;\r\nend$function$\n",
  "CREATE OR REPLACE FUNCTION public.inherit_account_group_inactive()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nbegin\n  if exists (\n    select 1 from public.account_group\n    where group_id = new.account_group_id and is_inactive\n  ) then\n    new.is_inactive := true;\n  end if;\n  return new;\nend;\n$function$\n",
  "CREATE OR REPLACE FUNCTION public.security_assert_role_access(p_resource_key text, p_action text DEFAULT 'view'::text)\n RETURNS void\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\ndeclare allowed boolean:=false;\nbegin\n if p_resource_key in('security:users','security:roles','security:user-roles','security:user-subsidiaries','security:permissions','security:role-permissions','security:role-access-matrix')then perform access_admin_private.access(substr(p_resource_key,10),p_action);return;end if;\n if public.app_is_admin()then return;end if;\n if p_action not in('view','create','edit','delete')then raise exception'La acción solicitada no es válida.';end if;\n select exists(select 1 from public.role_access_matrix m where m.role_id=public.app_active_role_id()and(\n    false  or(m.resource_key=p_resource_key and case p_action when'view'then m.can_view when'create'then m.can_create when'edit'then m.can_edit else m.can_delete end)\n ))into allowed;\n if not allowed then raise exception using errcode='42501',message='El rol activo no tiene permiso para realizar esta acción.';end if;\nend$function$\n",
  "CREATE OR REPLACE FUNCTION public.validate_bank_account_country()\n RETURNS trigger\n LANGUAGE plpgsql\n SET search_path TO 'public'\nAS $function$\ndeclare bank_country bigint; subsidiary_country bigint;\nbegin\n  select country_id into bank_country from public.banks where bank_id=new.bank_id;\n  select country_id into subsidiary_country from public.subsidiaries where subsidiary_id=new.subsidiary_id;\n  if bank_country is distinct from new.country_id then\n    raise exception 'El banco debe pertenecer al país seleccionado.';\n  end if;\n  if subsidiary_country is distinct from new.country_id then\n    raise exception 'La subsidiaria debe pertenecer al país seleccionado.';\n  end if;\n  return new;\nend;\n$function$\n"
];

async function installFunctions(db,file,names){
 const found=functionsIn(await source(file));
 for(const name of names){
  const matches=found.filter(item=>item.name===name);
  if(matches.length!==1)throw Error('Expected one real fixture function: '+name);
  await db.exec(matches[0].sql);
 }
}
export async function assumeGlobalFinancialUser(db,user=1,role=1,company=1,device=user,session=authSession(user)){
 await db.exec('reset role');
 await db.query('insert into user_role_sessions values($1,$2,$3) on conflict(session_id)do update set user_id=excluded.user_id,role_id=excluded.role_id',[session,user,role]);
 await db.query('insert into user_company_sessions values($1,$2,$3) on conflict(session_id)do update set user_id=excluded.user_id,subsidiary_id=excluded.subsidiary_id',[session,user,company]);
 await db.query("select set_config('request.jwt.claims',$1,false),set_config('request.headers',$2,false)",[
  JSON.stringify({sub:authId(user),email:'forged-context@example.invalid',session_id:session,role:'authenticated'}),
  JSON.stringify({'x-erp-device-hash':hash('device-'+device),'x-audit-execution-context-id':'synthetic-financial-'+user})
 ]);
 await db.exec('set role authenticated');
}
export async function captureGlobalFinancialMasterSchema(db){
 const tables=financialMasterResources.map(item=>item.table);
 const objects=(await db.query("select c.relname table_name,a.attname column_name,format_type(a.atttypid,a.atttypmod) type,a.attidentity identity,a.attnotnull not_null,pg_get_expr(d.adbin,d.adrelid) default_code from pg_class c join pg_attribute a on a.attrelid=c.oid left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where c.relnamespace='public'::regnamespace and c.relname=any($1) and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum",[tables])).rows;
 const constraints=(await db.query("select conrelid::regclass::text table_name,conname,convalidated,pg_get_constraintdef(oid) definition from pg_constraint where connamespace='public'::regnamespace and conrelid=any(select oid from pg_class where relnamespace='public'::regnamespace and relname=any($1)) order by table_name,conname",[tables])).rows;
 const triggers=(await db.query("select tgrelid::regclass::text table_name,tgname,tgenabled,pg_get_triggerdef(oid) definition,md5(pg_get_functiondef(tgfoid)) function_md5 from pg_trigger where not tgisinternal and tgrelid=any(select oid from pg_class where relnamespace='public'::regnamespace and relname=any($1)) order by table_name,tgname",[tables])).rows;
 const service=(await db.query("select c.relname table_name,p.privilege,has_table_privilege('service_role',c.oid,p.privilege) allowed from pg_class c cross join(values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN'))p(privilege)where c.relnamespace='public'::regnamespace and c.relname=any($1) order by c.relname,p.privilege",[tables])).rows;
 const sequences=(await db.query("select c.relname sequence_name,s.seqstart::text,s.seqincrement::text,s.seqmin::text,s.seqmax::text,s.seqcache::text,s.seqcycle,has_sequence_privilege('service_role',c.oid,'USAGE') usage,has_sequence_privilege('service_role',c.oid,'SELECT') select_allowed,has_sequence_privilege('service_role',c.oid,'UPDATE') update_allowed from pg_sequence s join pg_class c on c.oid=s.seqrelid where c.relnamespace='public'::regnamespace and c.relname=any($1) order by c.relname",[financialMasterResources.map(item=>item.table+'_'+item.id+'_seq')])).rows;
 const matrix=(await db.query("select md5(jsonb_agg(jsonb_build_array(role_id,resource_key,can_view,can_create,can_edit,can_delete)order by role_id,resource_key)::text) digest from role_access_matrix")).rows[0].digest;
 return{objects,constraints,triggers,service,sequences,matrix};
}

async function installAudit(db){
 await db.exec("alter table auth.users add column raw_app_meta_data jsonb default '{\"actor_type\":\"HUMAN\",\"actor_source\":\"Synthetic financial fixture\"}';alter table activity_log add column activity_id bigint generated always as identity primary key");
 const catalogs=await source('20260807080000_create_audit_catalogs.sql'),boundary=catalogs.indexOf('\ndo $$');
 if(boundary<0)throw Error('Audit schema boundary missing');
 await db.exec(catalogs.slice(0,boundary));
 const central=await source('20260826160000_enable_central_auditing.sql');
 await db.exec(central.slice(0,central.indexOf('create or replace function')));
 await installFunctions(db,'20260826160000_enable_central_auditing.sql',['audit_request_ip','audit_primary_key','install_audit_trigger']);
 await installFunctions(db,'20260929110000_gentia_brand_refresh.sql',['resolve_audit_actor']);
 await installFunctions(db,'20260913090000_actor_audit_engine.sql',['reject_audit_mutation','install_actor_audit']);
 await installFunctions(db,'20261026113000_redact_audit_secrets.sql',['audit_field_is_sensitive','audit_redact_jsonb','audit_redact_json_text']);
 for(const sql of capturedFunctions)await db.exec(sql);
 const raw=['audit_log','change_log','event_log','activity_log','deleted_records'];
 for(const table of raw)await db.query('select install_actor_audit($1::regclass)',[table]);
 for(const master of capturedMasters)for(const trigger of master.triggers)await db.exec(trigger.definition);
 // The raw audit store stays closed to browser clients, with the P81 service
 // CRUD/sequence ACL retained. Only synthetic records are produced here.
 await db.exec('revoke all on '+raw.join(',')+' from public,anon,authenticated;grant select,insert,update,delete on '+raw.join(',')+' to service_role');
 for(const table of raw){
  const sequences=(await db.query("select pg_get_serial_sequence($1,a.attname) name from pg_attribute a where a.attrelid=$1::regclass and a.attnum>0 and a.attidentity<>''",[table])).rows;
  for(const row of sequences)if(row.name)await db.exec('revoke all on sequence '+row.name+' from public,anon,authenticated;grant usage,select,update on sequence '+row.name+' to service_role');
 }
 await db.exec('revoke all on function install_actor_audit(regclass),install_audit_trigger(regclass),audit_field_is_sensitive(text),audit_redact_jsonb(jsonb),audit_redact_json_text(text) from public,anon,authenticated,service_role;revoke all on function resolve_audit_actor()from public,anon,authenticated');
}

export async function setupGlobalFinancialMasterSecurity(db,{currentCompatibility=false}={}){
 await setupSessionBoundarySecurity(db);
 for(const definition of capturedContextFunctions)await db.exec(definition);
 await db.exec('drop table chart_accounts;drop table account_group;create table countries(country_id bigint primary key,name text);insert into countries values(1,\'Synthetic Country One\'),(2,\'Synthetic Country Two\');alter table subsidiaries add column country_id bigint references countries(country_id);update subsidiaries set country_id=1');
 for(const master of capturedMasters){
  const columns=master.columns.map(column=>quote(column.name)+' '+column.type+(column.identity==='a'?' generated always as identity':column.default!==null?' default '+column.default:'')+(column.not_null?' not null':''));
  await db.exec('create table public.'+quote(master.name)+'('+columns.join(',')+')');
 }
 for(const master of capturedMasters){
  const constraints=[...master.constraints].sort((left,right)=>Number(/^(PRIMARY KEY|UNIQUE)/.test(right.definition))-Number(/^(PRIMARY KEY|UNIQUE)/.test(left.definition)));
  for(const constraint of constraints)await db.exec('alter table public.'+quote(master.name)+' add constraint '+quote(constraint.name)+' '+constraint.definition);
  for(const index of master.indexes)await db.exec(index.definition);
  // This standalone unique index is not represented by a pg_constraint row.
  if(master.name==='payment_methods')await db.exec('CREATE UNIQUE INDEX payment_methods_method_code_key ON public.payment_methods USING btree (method_code)');
 }
 // These companion tables are synthetic minimum shapes for real FK and
 // accounting-trigger behavior; this fixture does not revalidate their APIs.
 await db.exec("create table chart_accounts(account_id bigint generated always as identity primary key,account_number text not null unique,account_name text not null,category text not null,account_group_id bigint not null constraint chart_accounts_account_group_id_fkey references account_group(group_id),is_inactive boolean not null default false,pending_fx_revaluation boolean not null default false);create table bank_account(bank_account_id bigint primary key,bank_id bigint not null constraint bank_account_bank_id_fkey references banks(bank_id),country_id bigint,subsidiary_id bigint);create table customers(customer_id bigint primary key,payment_term_id bigint constraint customers_payment_term_id_fkey references payment_terms(term_id));create table bank_deposit_line(deposit_line_id bigint primary key,payment_method_id bigint constraint bank_deposit_line_payment_method_id_fkey references payment_methods(payment_method_id))");
 await installAudit(db);
 await db.exec('create trigger chart_account_auto_number before insert on chart_accounts for each row execute function assign_chart_account_number();create trigger chart_account_inherit_group_inactive before insert or update of account_group_id on chart_accounts for each row execute function inherit_account_group_inactive();create trigger chart_account_inherit_fx before insert or update of account_group_id,pending_fx_revaluation,category on chart_accounts for each row execute function inherit_account_fx_flag();create trigger bank_account_country_check before insert or update on bank_account for each row execute function validate_bank_account_country()');
 for(const {table}of financialMasterResources){
  const prefix=table==='account_group'?'accounting':table==='banks'?'banking':'configuration';
  await db.exec('alter table '+table+' enable row level security;grant select,insert,update,delete on '+table+' to anon,authenticated;grant all on '+table+' to service_role');
  for(const[command,suffix,clauses]of[['SELECT','select','using(true)'],['INSERT','insert','with check(true)'],['UPDATE','update','using(true)with check(true)'],['DELETE','delete','using(true)']])await db.exec('create policy '+prefix+'_'+suffix+' on '+table+' for '+command+' to authenticated '+clauses);
 }
 const sequences=financialMasterResources.map(item=>item.table+'_'+item.id+'_seq');
 await db.exec('grant usage,select,update on sequence '+sequences.join(',')+' to anon,authenticated,service_role');
 for(const[role,name]of[[6,'Group editor without chart'],[7,'Group creator'],[8,'Group deleter only'],[9,'Group delete and edit without chart'],[10,'Group and chart viewer'],[11,'Creator']]){
  await db.query('insert into roles(role_id,role_name,is_system_role)values($1,$2,false)',[role,name]);
  await db.query('insert into user_roles(user_id,role_id)values(1,$1)',[role]);
 }
 const grant=async(role,key,view,create,edit,remove)=>db.query('insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values($1,$2,$3,$4,$5,$6)on conflict(role_id,resource_key)do update set can_view=excluded.can_view,can_create=excluded.can_create,can_edit=excluded.can_edit,can_delete=excluded.can_delete',[role,key,view,create,edit,remove]);
 for(const {key}of financialMasterResources){
  await grant(1,key,true,true,true,true);
  await grant(2,key,true,false,false,false);
  await grant(3,key,false,true,true,true);
  await grant(6,key,true,false,true,false);
  await grant(11,key,true,true,false,false);
 }
 await grant(1,'accounting:chart-accounts',true,false,true,false);
 await grant(3,'accounting:chart-accounts',true,false,true,false);
 await grant(4,'legacy:all',true,true,true,true); // Current copied A06 function must ignore this.
 for(const[role,create,edit,remove]of[[7,true,false,false],[8,false,false,true],[9,false,true,true],[10,false,true,false]])await grant(role,'accounting:account-groups',true,create,edit,remove);
 await grant(10,'accounting:chart-accounts',true,false,false,false);
 await assumeGlobalFinancialUser(db,4,5);await db.exec('reset role');
 await db.exec("insert into account_group(group_id,group_code,group_name,category,level,parent_id,nature,financial_statement)overriding system value values(100,'100','Synthetic parent','Activo',1,null,'Deudora','Balance General'),(101,'1001','Synthetic child','Activo',2,100,'Deudora','Balance General'),(200,'200','Synthetic removable parent','Activo',1,null,'Deudora','Balance General'),(201,'2001','Synthetic removable child','Activo',2,200,'Deudora','Balance General'),(300,'300','Synthetic spare','Pasivo',1,null,'Acreedora','Balance General');insert into chart_accounts(account_id,account_number,account_name,category,account_group_id)overriding system value values(1000,'ignored','Synthetic parent account','Activo',100),(1001,'ignored','Synthetic child account','Activo',101);insert into banks(bank_id,bank_code,bank_name,country_id)overriding system value values(100,'SYN-A','Synthetic Bank One',1),(200,'SYN-B','Synthetic Bank Two',2);insert into bank_account values(1000,100,1,1);insert into payment_methods(payment_method_id,method_name,method_code,category,requires_bank_account,description)overriding system value values(100,'Synthetic cash','SYN-CASH','Synthetic',false,'Synthetic method'),(200,'Synthetic transfer','SYN-TRANSFER','Synthetic',true,'Synthetic method');insert into payment_terms(term_id,term_name,days_due,discount_days,discount_percentage)overriding system value values(100,'Synthetic thirty days',30,10,2),(200,'Synthetic fifteen days',15,0,0);insert into customers values(100,100);insert into bank_deposit_line values(100,100)");
 await db.exec("select set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");
 const compatibility=currentCompatibility?await installCurrentFinancialCompatibility(db):null;
 const baseline=await captureGlobalFinancialMasterSchema(db);
 await db.exec(await source(migration));
 return currentCompatibility?{baseline,compatibility}:baseline;
}

// Current-base compatibility variant. Read only committed repository migrations;
// never consume .local-tools captures or execute either complete migration here.
// Hashes pin LF-normalized bytes from base 15fd2d8f6ff67396a268bcc03cd6561ae9eff586.
export const currentFinancialCompatibilitySources=[
 {migration:'20261109184944_allow_chart_account_fx_revaluation_override.sql',sha256:'a8447127c886a16830af2e8a4b3a76b99ce3f0279d0bb0dc3b80b25bc971eb2b'},
 {migration:'20261202181612_bolivariano_ec_sat_payment_format.sql',sha256:'0250c428946866e514bf7c2e7e020faa537a20d752b8993c26dea836edbfeedc'}
];
function currentCompatibilitySection(sql,pattern,label){
 const matches=[...sql.matchAll(pattern)];
 if(matches.length!==1)throw Error('Expected one committed compatibility section: '+label);
 return matches[0][0];
}
async function installCurrentFinancialCompatibility(db){
 const sources=await Promise.all(currentFinancialCompatibilitySources.map(async item=>{
  const sql=(await source(item.migration)).replaceAll('\r\n','\n');
  if(hash(sql)!==item.sha256)throw Error('Committed compatibility source changed: '+item.migration);
  return sql;
 }));
 const [override,banks]=sources;
 const column=currentCompatibilitySection(override,/^alter table public\.chart_accounts add column pending_fx_revaluation_override boolean;$/gm,'override column');
 const inherit=currentCompatibilitySection(override,/^do \$inherit\$[\s\S]*?^end\$inherit\$;/gm,'current inherit replacement');
 const cascade=currentCompatibilitySection(override,/^do \$cascade\$[\s\S]*?^end\$cascade\$;/gm,'current cascade replacement');
 const trigger=currentCompatibilitySection(override,/^drop trigger chart_account_inherit_fx on public\.chart_accounts;\ncreate trigger chart_account_inherit_fx[\s\S]*?^on public\.chart_accounts for each row execute function public\.inherit_account_fx_flag\(\);/gm,'current inherit trigger');
 await db.exec([column,inherit,cascade,trigger].join('\n'));
 const codes=currentCompatibilitySection(banks,/^create table payment_batch_private\.bolivariano_bank_codes\(\n[\s\S]*?^\);/gm,'private bank-code NO ACTION FK');
 await db.exec('create schema payment_batch_private;revoke all on schema payment_batch_private from public,anon,authenticated,service_role');
 await db.exec(codes);
 await db.exec('alter table payment_batch_private.bolivariano_bank_codes enable row level security;revoke all on payment_batch_private.bolivariano_bank_codes from public,anon,authenticated,service_role');
 // Minimal synthetic companion shape: these posted movement sentinels test
 // preservation only, not the full ledger, chart writer or payment-batch APIs.
 await db.exec(`insert into chart_accounts(account_id,account_number,account_name,category,account_group_id,pending_fx_revaluation_override)overriding system value values
 (1100,'ignored','Synthetic explicit exclusion','Activo',100,false),
 (1101,'ignored','Synthetic explicit inclusion','Pasivo',100,true),
 (1102,'ignored','Synthetic nonmonetary account','Gasto',100,true);
 insert into payment_batch_private.bolivariano_bank_codes(bank_id,sat_code,source_reference)values(200,'34','Synthetic compatibility reference');
 create table journal_line(journal_line_id bigint primary key,account_id bigint not null references chart_accounts(account_id),debit numeric(18,2)not null,credit numeric(18,2)not null,currency_id bigint not null,exchange_rate numeric(18,6)not null);
 insert into journal_line values(1,1000,125.50,0,1,1),(2,1100,0,25.50,2,530.123456),(3,1101,0,100,1,1);`);
 return {schema:await captureCurrentFinancialCompatibility(db),state:await captureCurrentFinancialCompatibilityState(db)};
}
export async function setupCurrentGlobalFinancialMasterSecurity(db){
 return setupGlobalFinancialMasterSecurity(db,{currentCompatibility:true});
}
export async function captureCurrentFinancialCompatibility(db){
 const objects=(await db.query("select a.attrelid::regclass::text table_name,a.attname column_name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull not_null,a.attidentity identity,pg_get_expr(d.adbin,d.adrelid) default_code from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=any(array['chart_accounts'::regclass,'payment_batch_private.bolivariano_bank_codes'::regclass,'journal_line'::regclass])and a.attnum>0 and not a.attisdropped order by table_name,a.attnum")).rows;
 const functions=(await db.query("select oid::regprocedure::text signature,pg_get_functiondef(oid) definition,proowner::regrole::text owner,proacl::text acl from pg_proc where oid=any(array['inherit_account_fx_flag()'::regprocedure,'cascade_account_fx_flag()'::regprocedure,'cascade_inactive_account_group()'::regprocedure])order by signature")).rows;
 const triggers=(await db.query("select tgrelid::regclass::text table_name,tgname,tgenabled,pg_get_triggerdef(oid) definition from pg_trigger where not tgisinternal and tgrelid=any(array['account_group'::regclass,'chart_accounts'::regclass])order by table_name,tgname")).rows;
 const bankReferences=(await db.query("select conrelid::regclass::text table_name,conname,convalidated,condeferrable,condeferred,confdeltype,confupdtype,pg_get_constraintdef(oid) definition from pg_constraint where confrelid='banks'::regclass order by table_name,conname")).rows;
 const privateClientAcl=(await db.query("select client,has_schema_privilege(client,'payment_batch_private','USAGE') schema_usage,has_table_privilege(client,'payment_batch_private.bolivariano_bank_codes','SELECT') table_select,has_table_privilege(client,'payment_batch_private.bolivariano_bank_codes','INSERT') table_insert,has_table_privilege(client,'payment_batch_private.bolivariano_bank_codes','UPDATE') table_update,has_table_privilege(client,'payment_batch_private.bolivariano_bank_codes','DELETE') table_delete from(values('anon'),('authenticated'),('service_role'))roles(client)order by client")).rows;
 return {objects,functions,triggers,bankReferences,privateClientAcl};
}
export async function captureCurrentFinancialCompatibilityState(db){
 const snapshot={};
 for(const [name,table,key]of[
  ['groups','account_group','group_id'],['accounts','chart_accounts','account_id'],['banks','banks','bank_id'],
  ['privateBankCodes','payment_batch_private.bolivariano_bank_codes','bank_id'],['movements','journal_line','journal_line_id'],
  ['audit','audit_log','log_id'],['changes','change_log','change_id'],['deleted','deleted_records','deleted_id']
 ])snapshot[name]=(await db.query('select *from '+table+' order by '+key)).rows;
 return snapshot;
}
