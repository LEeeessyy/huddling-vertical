"use server";

import { authOrigin, createAuthClient } from "@/lib/supabase-auth";

export type LoginFeedback = { kind: "idle" | "sent" | "error"; message: string };

export async function sendLoginLink(_: LoginFeedback, form: FormData): Promise<LoginFeedback> {
  const value = form.get("email");
  const email = typeof value === "string" ? value.trim() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { kind: "error", message: "올바른 이메일 주소를 입력해 주세요." };
  }

  try {
    const supabase = await createAuthClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: new URL("/auth/callback", authOrigin()).href },
    });
    if (error?.status === 429) return { kind: "error", message: "잠시 기다린 후 다시 요청해 주세요." };
    if (!error) return { kind: "sent", message: "로그인 링크를 보냈어요. 메일을 요청한 브라우저에서 링크를 열어 주세요." };
  } catch {
    // Authentication errors are displayed without including emails or tokens.
  }
  return { kind: "error", message: "로그인 링크를 보내지 못했어요. 잠시 후 다시 시도해 주세요." };
}

export async function endLogin(): Promise<boolean> {
  try {
    const supabase = await createAuthClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    return !error;
  } catch {
    return false;
  }
}
