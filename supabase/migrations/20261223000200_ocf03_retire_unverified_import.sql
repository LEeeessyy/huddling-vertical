begin;

-- Apply after the application switches to the verified import flow.
revoke execute on function public.import_txt_s10(text,jsonb,boolean) from public,anon,authenticated;
revoke execute on function public.import_url_s11(text,jsonb,text,boolean) from public,anon,authenticated;
revoke execute on function public.import_pdf_s12(text,jsonb,boolean) from public,anon,authenticated;
revoke execute on function public.import_docx_s13(text,jsonb,boolean) from public,anon,authenticated;

commit;
