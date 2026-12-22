import Link from "next/link";
import { Suspense } from "react";
import LoginForm from "./login-form";
import "../geulit-ui.css";

export default function LoginPage() {
  return (
    <main className="geulit-login">
      <header className="geulit-login-header">
        <strong>글잇</strong>
      </header>
      <div className="geulit-login-content max-w-lg">
        <h1>로그인</h1>
        <Suspense fallback={<p className="geulit-login-notice" role="status">로그인 상태를 확인하는 중…</p>}>
          <LoginForm />
        </Suspense>
        <div className="geulit-login-guest">
          <Link className="geulit-login-secondary" href="/">홈에서 읽기 시작하기</Link>
          <p>로그인 없이도 글을 읽을 수 있어요.</p>
        </div>
      </div>
    </main>
  );
}
