import Link from "next/link";
import HomeAccountLinks from "./home-account-links";
import ImportSwitcher from "./import-switcher";
import "./geulit-ui.css";

export default function Home() {
  return (
    <main className="geulit-home">
      <div className="geulit-brand-bar">
        <strong>글잇</strong>
        <Link href="/login" className="text-sm underline">로그인</Link>
      </div>
      <HomeAccountLinks />
      <h1 className="text-2xl font-semibold">읽을 글 가져오기</h1>
      <p className="mb-4">읽고 싶은 글을 가져와 나만의 속도로 읽어 보세요.</p>
      <ImportSwitcher />
      <section className="geulit-example">
        <h2 className="text-2xl font-semibold">테스트 글 읽기</h2>
        <p>준비된 글로 읽기와 맥락 확인을 시작할 수 있어요.</p>
        <Link prefetch={false} className="app-button" href="/read/00000000-0000-4000-8000-000000000002">읽기 시작하기</Link>
      </section>
    </main>
  );
}


