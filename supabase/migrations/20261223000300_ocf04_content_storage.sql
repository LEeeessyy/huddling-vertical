begin;

create table s5_private.document_content (
  document_id uuid not null,
  version integer not null,
  schema_version integer not null check (schema_version = 1),
  source jsonb not null check (jsonb_typeof(source) = 'object'),
  primary key (document_id,version),
  foreign key (document_id,version) references public.documents(id,version) on delete cascade
);

create table s5_private.content_blocks (
  document_id uuid not null,
  version integer not null,
  block_id text not null check (char_length(block_id) between 1 and 128),
  ordinal integer not null check (ordinal > 0),
  parent_id text,
  paragraph_ordinal integer,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  primary key (document_id,version,block_id),
  unique (document_id,version,ordinal),
  unique (document_id,version,paragraph_ordinal),
  foreign key (document_id,version) references s5_private.document_content on delete cascade,
  foreign key (document_id,version,parent_id) references s5_private.content_blocks,
  foreign key (document_id,version,paragraph_ordinal)
    references public.paragraphs(document_id,version,ordinal) on delete cascade
);

alter table s5_private.document_content enable row level security;
alter table s5_private.content_blocks enable row level security;
revoke all on s5_private.document_content, s5_private.content_blocks from public,anon,authenticated,service_role;

-- Internal only. The text is reconstructed from the existing paragraph rows.
create function s5_private.read_content_ocf04(p_doc uuid,p_version integer)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('content',jsonb_build_object('schemaVersion',d.schema_version,'source',d.source,
    'blocks', jsonb_agg(b.payload || jsonb_build_object('id',b.block_id,'ordinal',b.ordinal)
      || case when b.parent_id is null then '{}'::jsonb else jsonb_build_object('parentId',b.parent_id) end
      || case when p.id is null then '{}'::jsonb else jsonb_build_object('text',p.text) end order by b.ordinal)),
    'blockParagraphIds',coalesce(jsonb_object_agg(b.block_id,p.id) filter (where p.id is not null),'{}'::jsonb))
  from s5_private.document_content d
  join s5_private.content_blocks b using (document_id,version)
  left join public.paragraphs p on p.document_id=b.document_id and p.version=b.version and p.ordinal=b.paragraph_ordinal
  where d.document_id=p_doc and d.version=p_version
  group by d.document_id,d.version,d.schema_version,d.source;
$$;
revoke all on function s5_private.read_content_ocf04(uuid,integer) from public,anon,authenticated,service_role;

-- Only the server may call this after obtaining and validating an independent original.
-- Existing import confirmation, reading session, opt-in, and deduplication are reused.
create function public.import_verified_content_ocf04(
  p_request uuid,p_expires bigint,p_owner uuid,p_title text,p_original text,
  p_format text,p_content jsonb,p_measure boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_doc uuid;
  v_lines jsonb;
  v_block jsonb;
  v_id text;
  v_parent text;
  v_kind text;
  v_parent_kind text;
  v_ordinal integer;
  v_last integer := 0;
  v_paragraph integer := 0;
  v_url text;
  v_stored jsonb;
begin
  if p_format is null or p_format not in ('txt','url','docx','pdf') or
    p_content is null or octet_length(p_content::text) > 4000000 or
    jsonb_typeof(p_content) <> 'object' or p_content->'schemaVersion' is distinct from '1'::jsonb or
    jsonb_typeof(p_content->'source') is distinct from 'object' or
    jsonb_typeof(p_content->'blocks') is distinct from 'array' then
    raise exception 'Invalid verified content' using errcode='22023';
  end if;
  if jsonb_array_length(p_content->'blocks') not between 1 and 4000 or
     exists(select 1 from jsonb_each(p_content->'source') x
            where x.key not in ('url','requestedUrl','title','author','publishedAt')
               or jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 2048) then
    raise exception 'Invalid verified source' using errcode='22023';
  end if;
  v_url := p_content->'source'->>'url';
  if (p_format = 'url' and (v_url is null or v_url !~ '^https?://[^/@[:space:]]+(/|[?]|$)')) or
     (p_format <> 'url' and v_url is not null) then
    raise exception 'Invalid source URL' using errcode='22023';
  end if;

  select jsonb_agg(b.value->'text' order by b.pos) into v_lines
    from jsonb_array_elements(p_content->'blocks') with ordinality b(value,pos)
    where b.value ? 'text';
  if v_lines is null then raise exception 'No reading paragraphs' using errcode='22023'; end if;
  v_result := public.import_verified_txt_ocf03(p_request,p_expires,p_owner,p_title,p_original,v_lines,p_measure);
  if v_result is null then return null; end if;
  v_doc := (v_result->'document'->>'id')::uuid;
  insert into s5_private.document_content values (v_doc,1,1,p_content->'source');

  for v_block in select value from jsonb_array_elements(p_content->'blocks') loop
    v_id := v_block->>'id';
    v_parent := v_block->>'parentId';
    v_kind := v_block->>'kind';
    v_ordinal := (v_block->>'ordinal')::integer;
    if jsonb_typeof(v_block->'id') is distinct from 'string' or
       jsonb_typeof(v_block->'ordinal') is distinct from 'number' or v_ordinal <= v_last or
       jsonb_typeof(v_block->'locator') is distinct from 'string' or v_block->>'locator' = '' or
       v_block ? 'paragraphId' or v_kind is null or
       v_kind not in ('paragraph','title','heading','caption','item','quote','cell','list','figure','table','image','graph','formula') then
      raise exception 'Invalid content block' using errcode='22023';
    end if;
    if (v_kind in ('paragraph','title','heading','caption','item','quote','cell')) <> (v_block ? 'text') or
       (p_format = 'txt' and v_kind <> 'paragraph') then
      raise exception 'Invalid text projection' using errcode='22023';
    end if;
    v_last := v_ordinal;
    if v_parent is not null then
      select payload->>'kind' into v_parent_kind from s5_private.content_blocks
        where document_id=v_doc and version=1 and block_id=v_parent;
      if not found then raise exception 'Parent must precede child in this document' using errcode='22023'; end if;
    else
      v_parent_kind := null;
    end if;
    if (v_kind = 'caption' and coalesce(v_parent_kind,'') not in ('figure','table'))
      or (v_kind = 'cell' and v_parent_kind is distinct from 'table')
      or (v_kind = 'item' and v_parent_kind is distinct from 'list') then
      raise exception 'Invalid block relationship' using errcode='22023';
    end if;
    if v_block ? 'text' then v_paragraph := v_paragraph+1; end if;
    insert into s5_private.content_blocks values (
      v_doc,1,v_id,v_ordinal,v_parent,case when v_block ? 'text' then v_paragraph end,
      v_block - array['id','ordinal','parentId','text']
    );
  end loop;

  -- A written table header cannot refer outside its table or document.
  if exists (
    select 1 from s5_private.content_blocks b
    cross join lateral jsonb_array_elements_text(coalesce(b.payload->'headers','[]'::jsonb)) h(id)
    where b.document_id=v_doc and b.version=1 and b.payload->>'kind'='cell'
      and not exists (select 1 from s5_private.content_blocks c
        where c.document_id=b.document_id and c.version=b.version and c.block_id=h.id
          and c.parent_id=b.parent_id and c.block_id<>b.block_id and c.payload->'header'='true'::jsonb)
  ) then raise exception 'Invalid cell header reference' using errcode='22023'; end if;

  v_stored := s5_private.read_content_ocf04(v_doc,1);
  if convert_to((v_stored->'content')::text,'UTF8') is distinct from convert_to(p_content::text,'UTF8') then
    raise exception 'Stored blocks differ from verified content' using errcode='22023';
  end if;

  -- Keep the existing session and metrics contracts. Outer failure rolls back both.
  if p_format <> 'txt' then
    update public.documents set source_type=p_format,source_url=v_url where id=v_doc;
    update public.events set status=p_format
      where session_id=(v_result->>'sessionId')::uuid and type='content_import_success';
  end if;
  return v_result || v_stored;
end;
$$;
revoke all on function public.import_verified_content_ocf04(uuid,bigint,uuid,text,text,text,jsonb,boolean)
  from public,anon,authenticated;
grant execute on function public.import_verified_content_ocf04(uuid,bigint,uuid,text,text,text,jsonb,boolean) to service_role;

create function public.open_reading_ocf04(p_document_id uuid,p_tab_token text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_content jsonb;
begin
  v_result := public.open_reading_s2(p_document_id,p_tab_token);
  if v_result is null then return null; end if;
  v_content := s5_private.read_content_ocf04(p_document_id,(v_result->'document'->>'version')::integer);
  if v_content is null then return v_result; end if;
  return v_result || v_content;
end;
$$;
revoke all on function public.open_reading_ocf04(uuid,text) from public;
grant execute on function public.open_reading_ocf04(uuid,text) to anon,authenticated;

commit;
