import Link from "next/link";
import "./geulit-ui.css";

export default function NotFound() {
  return <main className="geulit-management">
    <header className="geulit-management-header"><strong>글잇</strong></header>
    <div className="geulit-management-content geulit-fallback-content max-w-lg">
      <h1>페이지를 찾을 수 없어요</h1>
      <p>주소를 확인하거나 홈으로 이동해 글을 읽어 보세요.</p>
      <Link href="/" className="geulit-action geulit-action-primary">홈으로 이동</Link>
    </div>
  </main>;
}
