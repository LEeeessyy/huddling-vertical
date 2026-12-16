import Link from "next/link";
import { Suspense } from "react";
import LoginForm from "./login-form";

export default function LoginPage() {
  return (
    <main className="mx-auto w-full max-w-lg space-y-4 px-6 py-10">
      <h1 className="text-2xl font-semibold">로그인</h1>
      <Suspense fallback={<p role="status">로그인 상태를 확인하는 중…</p>}>
        <LoginForm />
      </Suspense>
      <Link className="underline" href="/">홈에서 읽기 시작하기</Link>
    </main>
  );
}
