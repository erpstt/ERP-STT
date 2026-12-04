DO $fix$
declare item record; definition text; ar text; rest text; pos integer; pattern text; replacement text;
begin
for item in select * from(values
('public.run_aging_report_before_original_currency_reconciliation(text,jsonb)','82ff52c16dd8a00ed4b1e1df679ed832'),
('report_delivery_private.run_aging_report_before_original_currency_reconciliation(text,jsonb)','82ff52c16dd8a00ed4b1e1df679ed832'),
('public.aging_original_currency_breakdown(text,jsonb,boolean)','a620fd3688fe661a8681fa6ea409be5f')
)v(signature,source_hash) loop
 if md5((select prosrc from pg_proc where oid=item.signature::regprocedure))<>item.source_hash then raise exception 'Reviewed report changed: %',item.signature;end if;
 definition:=pg_get_functiondef(item.signature::regprocedure);
 pos:=regexp_instr(definition,'elsif\s+p_kind\s*=\s*''AP''');
 if item.signature like '%breakdown%' then pos:=position('union all' in definition);end if;
 if pos=0 then raise exception 'AR boundary missing';end if;
 ar:=left(definition,pos-1);rest:=substr(definition,pos);
 pattern:='applied.amount\*coalesce\(\s*nullif\(payment.exchange_rate,0\),\s*nullif\(payment_transaction.exchange_rate,0\),1\s*\)';
 replacement:='applied.amount*case when coalesce(payment.currency_id,payment_transaction.currency_id,invoice.currency_id,tran.currency_id)=coalesce(invoice.currency_id,tran.currency_id) then coalesce(nullif(invoice.exchange_rate,0),nullif(tran.exchange_rate,0),1) else coalesce(nullif(payment.exchange_rate,0),nullif(payment_transaction.exchange_rate,0),1) end ';
 -- Replace local-valued applications only; original cross-currency conversion remains intact.
 if item.signature like '%breakdown%' then
  pattern:='(case when p_local then\s*)'||pattern;
 else
  pattern:='(else )'||pattern||'(?=end)';
 end if;
 if (select count(*) from regexp_matches(ar,pattern,'g'))<>(case when item.signature like '%breakdown%' then 1 else 2 end) then raise exception 'Rate expressions changed: %',item.signature;end if;
 ar:=regexp_replace(ar,pattern,E'\\1'||replacement,'g');
 execute ar||rest;
end loop;
end $fix$;
