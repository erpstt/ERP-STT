import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
export async function supportDb(){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role;create schema asset_posting_private;create schema storage;
 create function asset_posting_private.identity()returns bigint language plpgsql as $$begin if current_setting('test.session',true)='no' then raise exception using errcode='42501',message='No session';end if;return 1;end$$;
 create function app_is_admin()returns boolean language sql as $$select coalesce(current_setting('test.admin',true),'yes')='yes'$$;
 create function app_user_id()returns bigint language sql as $$select coalesce(nullif(current_setting('test.uid',true),''),'1')::bigint$$;
 create function app_active_role_id()returns bigint language sql as $$select coalesce(nullif(current_setting('test.role',true),''),'1')::bigint$$;
 create table users(user_id bigint primary key,email text,first_name text,last_name text,is_active boolean);insert into users values(1,'ana@example.com','Ana','Pérez',true),(2,'danny.valderrama@grupostt.com','Danny','Valderrama',true),(3,'luis@example.com','Luis','Alba',true);
 create table roles(role_id bigint primary key,role_name text);insert into roles values(1,'Administrador'),(2,'Contador');create table user_roles(user_id bigint,role_id bigint);insert into user_roles values(1,1),(2,1),(3,1);
 create table countries(country_id bigint primary key,name text);insert into countries values(1,'Ecuador'),(2,'Costa Rica');create table subsidiaries(subsidiary_id bigint primary key,name text,country_id bigint,is_active boolean);insert into subsidiaries values(1,'Empresa Ecuador',1,true),(2,'Empresa Costa Rica',2,true);
 create table user_subsidiaries(user_id bigint,subsidiary_id bigint);insert into user_subsidiaries values(1,1),(2,1),(3,1);
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of['20261130223842_gentia_support_pilot.sql','20261130233605_support_service_levels_and_routing.sql','20261130235238_support_dashboard.sql','20261201000901_fix_support_settings_save.sql','20261201003512_clarify_support_email_messages.sql','20261201005415_open_support_requester_access.sql','20261201010959_support_holiday_reasons_cr_2027.sql','20261201213251_support_unused_catalog_deletion.sql'])await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
 return db;
}
