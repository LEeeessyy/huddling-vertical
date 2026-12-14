begin;

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  title text not null,
  kind text not null check (kind in ('test', 'private')),
  unique (id, version),
  check (kind <> 'test' or owner_id is null)
);

create table public.paragraphs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  version integer not null,
  ordinal integer not null check (ordinal > 0),
  text text not null,
  foreign key (document_id, version) references public.documents(id, version) on delete cascade,
  unique (document_id, version, ordinal)
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  owner_id uuid references auth.users(id) on delete cascade,
  token_hash text unique,
  last_active_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active', 'ended', 'expired')),
  condition text not null default 'normal' check (condition in ('normal', 'baseline', 'experiment')),
  check ((owner_id is null) = (token_hash is not null))
);

alter table public.documents enable row level security;
alter table public.paragraphs enable row level security;
alter table public.sessions enable row level security;

revoke all on public.documents, public.paragraphs, public.sessions from anon, authenticated;
grant select on public.documents, public.paragraphs to anon, authenticated;
grant select (id, document_id, owner_id, last_active_at, status, condition) on public.sessions to authenticated;

create policy documents_read on public.documents for select to anon, authenticated
using (kind = 'test' or owner_id = (select auth.uid()));

create policy paragraphs_read on public.paragraphs for select to anon, authenticated
using (exists (select 1 from public.documents d where d.id = document_id and d.version = paragraphs.version));

create policy sessions_owner_read on public.sessions for select to authenticated
using (owner_id = (select auth.uid()));

-- The only anonymous private-document access path is this narrowly scoped RPC.
-- Its explicit checks are required because SECURITY DEFINER bypasses table RLS.
create function public.open_reading_s2(p_document_id uuid, p_tab_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_user uuid := auth.uid();
  v_session uuid;
  v_token text;
  v_paragraphs jsonb;
begin
  select * into v_doc from public.documents d
  where d.id = p_document_id and (
    d.kind = 'test'
    or (v_user is not null and d.owner_id = v_user)
    or (v_user is null and d.kind = 'private' and d.owner_id is null
      and p_tab_token is not null and length(p_tab_token) = 72
      and exists (
        select 1 from public.sessions s
        where s.document_id = d.id and s.owner_id is null
          and s.status = 'active' and s.last_active_at > now() - interval '24 hours'
          and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')
      ))
  );
  if not found then return null; end if;

  select jsonb_agg(jsonb_build_object('id', p.id, 'ordinal', p.ordinal, 'text', p.text)
                   order by p.ordinal)
    into v_paragraphs
    from public.paragraphs p
    where p.document_id = v_doc.id and p.version = v_doc.version;

  if v_paragraphs is null then return null; end if;

  if v_user is null then
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;
  end if;

  insert into public.sessions (document_id, owner_id, token_hash)
  values (v_doc.id, v_user, case when v_token is not null
    then encode(sha256(convert_to(v_token, 'UTF8')), 'hex') end)
  returning id into v_session;

  return jsonb_build_object('document', jsonb_build_object(
      'id', v_doc.id, 'title', v_doc.title, 'version', v_doc.version),
    'paragraphs', v_paragraphs, 'sessionId', v_session, 'tabToken', v_token);
end;
$$;

revoke all on function public.open_reading_s2(uuid, text) from public;
grant execute on function public.open_reading_s2(uuid, text) to anon, authenticated;

-- Original text written for this MVP; no third-party source or copyrighted excerpt.
insert into public.documents (id, title, kind) values
('00000000-0000-4000-8000-000000000002', '도시의 작은 쉼표', 'test');

insert into public.paragraphs (document_id, version, ordinal, text)
select '00000000-0000-4000-8000-000000000002'::uuid, 1, n, body
from (values
(1, '도시를 걷다 보면 같은 길에서도 매일 다른 풍경을 만나게 된다. 어제는 지나쳤던 가게의 작은 간판이 오늘은 눈에 들어온다. 멀리서 보던 나무의 잎도 가까이 가면 각기 다른 모양을 하고 있다.'),
(2, '이런 차이는 도시 자체가 바뀌어서만 생기는 것은 아니다. 걷는 사람의 속도와 관심이 달라지면 눈앞에 놓인 정보 가운데 무엇을 발견하는지도 달라진다. 목적지에 서둘러 갈 때와 산책할 때 같은 거리가 다르게 느껴지는 이유다.'),
(3, '동네의 작은 벤치는 이러한 차이를 관찰하기 좋은 장소다. 버스를 기다리는 사람, 전화하는 사람, 잠시 쉬는 사람은 같은 벤치를 서로 다른 목적으로 이용한다. 벤치의 위치와 그늘의 유무는 머무르는 경험에도 영향을 준다.'),
(4, '공공 공간을 계획할 때는 공간의 크기만큼이나 사람들이 그곳에서 할 수 있는 행동을 살펴볼 필요가 있다. 넓은 광장이라도 앉을 곳이나 비를 피할 곳이 없다면 누군가에게는 오래 머물기 어려운 장소가 된다.'),
(5, '반대로 좁은 골목에서도 편안하게 쉴 수 있는 작은 공간을 발견할 수 있다. 가게 앞에 놓인 의자, 건물 사이로 들어오는 햇빛, 잠시 멈출 수 있는 여유가 보행자의 경험을 풍부하게 만들기도 한다.'),
(6, '이때 중요한 것은 모든 사람이 같은 방식으로 공간을 이용하리라고 가정하지 않는 것이다. 어린아이를 돌보는 사람과 무거운 짐을 든 사람은 쉬어야 하는 순간이 다를 수 있다. 이동에 필요한 조건 역시 서로 다르다.'),
(7, '실제 이용자의 행동을 관찰하고 이유를 듣는 과정은 이러한 차이를 이해하는 데 도움이 된다. 다만 관찰만으로 그 사람의 의도를 확정할 수는 없다. 비어 있는 의자가 불편해서 쓰이지 않는 것인지, 단순히 그 순간 필요한 사람이 없는 것인지는 추가로 살펴봐야 한다.'),
(8, '도시의 쉼표는 거대한 시설이 아니어도 만들어질 수 있다. 작은 선택이 누군가에게 잠시 머무를 기회를 준다. 좋은 공간을 고민한다는 것은 더 많은 종류의 사람이 자신의 속도로 이동하고 쉴 수 있는 조건을 찾는 일일지도 모른다.')
) as source(n, body);

commit;
