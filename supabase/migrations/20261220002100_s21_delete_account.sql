begin;
-- S21: called only by an authenticated Auth Admin deleteUser operation.
-- FK cascades remove documents, paragraphs, positions, sessions, recoveries,
-- consents; non-FK measurement rows must be explicitly removed before cascade.
create function s5_private.delete_account_events_s21()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.events e where exists(select 1 from public.sessions s where s.id=e.session_id and s.owner_id=old.id);
  return old;
end;
$$;
revoke all on function s5_private.delete_account_events_s21() from public,anon,authenticated;
create trigger huddling_delete_account_events before delete on auth.users
for each row execute function s5_private.delete_account_events_s21();

-- Enable the account RPCs only after both deletion functions and the account trigger exist.
grant select on public.reading_positions to authenticated;
grant execute on function public.connect_reading_s16(uuid,text,uuid,integer,uuid,double precision) to authenticated;
grant execute on function public.save_position_s17(uuid,uuid,integer,uuid,double precision) to authenticated;
grant execute on function public.recent_readings_s18() to authenticated;
grant execute on function public.read_position_s18(uuid) to authenticated;
grant execute on function public.delete_reading_s19(uuid) to authenticated;
commit;
