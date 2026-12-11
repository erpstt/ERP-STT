set local lock_timeout='5s';
-- The delay starts when SMTP accepts the resolution notice for this exact
-- recorded transition and requester, not when the case changes state.
create function support_private.csat_invitation_ready(p_message bigint,p_at timestamptz)
returns boolean language sql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
 select exists(
  select 1 from support_private.messages m
  join support_private.email_jobs e on e.case_id=m.case_id and e.event_key='reply:'||m.request_id
  join support_private.csat_surveys s on s.resolution_message_id=m.id
  where m.id=p_message and e.recipient_kind='SOLICITANTE'
   and lower(e.recipient)=lower(s.snapshot->>'recipient')
   and e.status='ENVIADO' and e.sent_at+interval '3 minutes'<=p_at
 )
$$;
revoke all on function support_private.csat_invitation_ready(bigint,timestamptz) from public,anon,authenticated,service_role;

-- Preserve function identity, grants and all lease / reopening protections.
do $$declare definition text;marker text;begin
 definition:=pg_get_functiondef('public.support_csat_claim()'::regprocedure);
 marker:='where(d.status in(''PENDIENTE'',''ERROR'')and d.attempts<3 and d.available_at<=t)';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'CSAT claim candidate changed';end if;
 definition:=replace(definition,marker,'where(d.status in(''PENDIENTE'',''ERROR'')and d.attempts<3 and d.available_at<=t and(d.kind<>''INVITACION''or support_private.csat_invitation_ready(s.resolution_message_id,t)))');
 marker:='update support_private.csat_deliveries set status=''ENVIANDO'',attempts=attempts+1';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'CSAT claim lease changed';end if;
 definition:=replace(definition,marker,'if claimed.kind=''INVITACION''and not support_private.csat_invitation_ready(survey.resolution_message_id,t)then continue;end if; '||marker);
 execute definition;

 definition:=pg_get_functiondef('public.support_csat_prepare(uuid,uuid,text)'::regprocedure);
 marker:='if d.kind=''INVITACION''then update support_private.csat_surveys set token_hash=p_token_hash where id=s.id;end if;';
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'CSAT prepare changed';end if;
 execute replace(definition,marker,'if d.kind=''INVITACION''and not support_private.csat_invitation_ready(s.resolution_message_id,t)then return null;end if; '||marker);
end $$;
notify pgrst,'reload schema';
