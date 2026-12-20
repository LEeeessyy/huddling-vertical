import Link from "next/link";
import HomeAccountLinks from "./home-account-links";
import ImportForm from "./import-form";
import UrlImportForm from "./url-import-form";
import DocxImportForm from "./docx-import-form";
import PdfImportForm from "./pdf-import-form";

export default function Home() {
  return (
    <main className="home-page mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <p className="text-xs tracking-widest">HUDDLING CLUB</p>
        <Link href="/login" className="text-sm underline">로그인</Link>
      </div>
      <HomeAccountLinks />
      <h1 className="text-2xl font-semibold">읽기의 흐름을 이어가요</h1>
      <p className="mb-4">긴 글을 읽다가 맥락이 흐려지면 앞선 내용을 확인하고 읽던 자리로 돌아오세요.</p>
      <section className="app-card space-y-4">
        <h2 className="text-2xl font-semibold">테스트 글 읽기</h2>
        <p>준비된 글로 읽기와 맥락 확인을 시작할 수 있어요.</p>
        <Link prefetch={false} className="app-button app-button-primary" href="/read/00000000-0000-4000-8000-000000000002">읽기 시작하기</Link>
      </section>
      <ImportForm />
      <UrlImportForm />
      <PdfImportForm />
      <DocxImportForm />
    </main>
  );
}

