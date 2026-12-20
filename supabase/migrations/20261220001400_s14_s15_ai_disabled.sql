begin;
alter table public.consents drop constraint consents_type_check,
  add constraint consents_type_check check (type in ('analytics','ai'));

-- No provider, no consent grant, no external request. Decline/withdraw are
-- independent of analytics consent; scope is the verified active session.
create function public.ai_choice_s14(p_session_id uuid,p_tab_token text,p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_session uuid; v_granted boolean;
begin
  if p_action is null or p_action not in ('status','decline','withdraw','grant') then
    raise exception 'Invalid action' using errcode='22023';
  end if;
  select s.id into v_session from public.sessions s where s.id=p_session_id and s.status='active'
    and s.last_active_at>now()-interval '24 hours'
    and ((auth.uid() is not null and s.owner_id=auth.uid()) or
      (auth.uid() is null and s.owner_id is null and length(p_tab_token)=72
       and s.token_hash=encode(sha256(convert_to(p_tab_token,'UTF8')),'hex'))) for update;
  if not found then return null; end if;
  if p_action in ('decline','withdraw') then
    update public.consents set withdrawn_at=clock_timestamp()
      where subject_id=v_session and type='ai' and withdrawn_at is null;
  end if;
  select exists(select 1 from public.consents where subject_id=v_session and type='ai' and withdrawn_at is null)
    into v_granted;
  return jsonb_build_object('enabled',false,'granted',v_granted,'provider',null,'policyVersion',null);
end;
$$;
revoke all on function public.ai_choice_s14(uuid,text,text) from public;
grant execute on function public.ai_choice_s14(uuid,text,text) to anon,authenticated;

-- Verify the active recovery proof and origin but return no content or
-- external request until a separately reviewed provider policy is deployed.
create function public.ai_recommend_s15(p_session_id uuid,p_tab_token text,p_document_id uuid,
 p_version integer,p_origin_id uuid,p_attempt_id uuid,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_session public.sessions%rowtype;
begin
  select * into v_session from public.sessions s where s.id=p_session_id and s.document_id=p_document_id
    and s.status='active' and s.condition<>'baseline' and s.last_active_at>now()-interval '24 hours'
    and ((auth.uid() is not null and s.owner_id=auth.uid()) or
      (auth.uid() is null and s.owner_id is null and length(p_tab_token)=72
       and s.token_hash=encode(sha256(convert_to(p_tab_token,'UTF8')),'hex'))) for update;
  if not found or p_proof is null or p_proof is distinct from
    s5_private.recovery_proof(p_session_id,p_document_id,p_version,p_origin_id,p_attempt_id) then return null; end if;
  if not exists(select 1 from public.paragraphs p where p.id=p_origin_id and p.document_id=p_document_id and p.version=p_version)
    or (v_session.owner_id is not null and not exists(select 1 from public.recoveries r
      where r.id=p_attempt_id and r.session_id=p_session_id and r.origin_paragraph_id=p_origin_id and r.status in ('started','return_failed')))
    then return null; end if;
  return jsonb_build_object('kind','disabled','recommendations','[]'::jsonb);
end;
$$;
revoke all on function public.ai_recommend_s15(uuid,text,uuid,integer,uuid,uuid,text) from public;
grant execute on function public.ai_recommend_s15(uuid,text,uuid,integer,uuid,uuid,text) to anon,authenticated;
commit;
