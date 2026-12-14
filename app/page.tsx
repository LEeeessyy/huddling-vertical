import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <h1 className="text-center text-3xl font-semibold tracking-tight">
        나만의 MVP, 여기서 시작해요
      </h1>
      <Link prefetch={false} className="rounded border px-4 py-2" href="/read/00000000-0000-4000-8000-000000000002">테스트 글 읽기</Link>
    </main>
  );
}
