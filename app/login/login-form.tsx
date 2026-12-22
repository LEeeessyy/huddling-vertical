"use client";

import { useActionState, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { endLogin, sendLoginLink, type LoginFeedback } from "./actions";

const initial: LoginFeedback = { kind: "idle", message: "" };
type Session = { kind: "loading" | "guest" | "error" } | { kind: "signed-in"; email: string };

export default function LoginForm() {
  const params = useSearchParams();
  const [feedback, formAction, pending] = useActionState(sendLoginLink, initial);
  const [email, setEmail] = useState("");
  const [session, setSession] = useState<Session>({ kind: "loading" });
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function loadSession() {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Session unavailable");
        const { email } = await response.json();
        if (!controller.signal.aborted) {
          setSession(typeof email === "string" ? { kind: "signed-in", email } : { kind: "guest" });
        }
      } catch {
        if (!controller.signal.aborted) setSession({ kind: "error" });
      }
    }
    void loadSession();
    return () => controller.abort();
  }, []);

  async function signOut() {
    setEnding(true);
    setEndError(false);
    try {
      if (await endLogin()) {
        window.location.replace("/login");
        return;
      }
    } catch {
      // Retain the visible account state if logout did not complete.
    }
    setEndError(true);
    setEnding(false);
  }

  if (session.kind === "loading") return <p className="geulit-login-notice" role="status">로그인 상태를 확인하는 중…</p>;
  if (session.kind === "signed-in") {
    return (
      <section className="geulit-login-stack">
        <p className="geulit-login-notice" role="status"><strong>{session.email}</strong> 계정으로 로그인했어요.</p>
        <button type="button" className="geulit-login-primary" onClick={signOut} disabled={ending}>
          {ending ? "로그아웃 중…" : "로그아웃"}
        </button>
        {endError && <p className="geulit-login-notice" role="alert">로그아웃하지 못했어요. 다시 시도해 주세요.</p>}
      </section>
    );
  }

  return (
    <form action={formAction} className="geulit-login-stack">
      <p className="geulit-login-description">이메일로 받은 링크를 열면 로그인할 수 있어요.</p>
      {session.kind === "error" && <p className="geulit-login-notice" role="alert">로그인 상태를 확인하지 못했어요.</p>}
      {params.get("error") === "link" && feedback.kind === "idle" && (
        <p className="geulit-login-notice" role="alert">로그인 링크를 확인하지 못했어요. 새 링크를 요청한 뒤 같은 브라우저에서 열어 주세요.</p>
      )}
      <label className="geulit-login-field">
        이메일
        <input name="email" type="email" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} aria-describedby={feedback.kind === "error" ? "login-feedback" : undefined} className="geulit-login-input" />
      </label>
      <button type="submit" disabled={pending} className="geulit-login-primary">
        {pending ? "보내는 중…" : "로그인 링크 보내기"}
      </button>
      {feedback.kind === "sent" && <p className="geulit-login-notice" role="status">{feedback.message}</p>}
      {feedback.kind === "error" && <p id="login-feedback" className="geulit-login-notice" role="alert">{feedback.message}</p>}
    </form>
  );
}
