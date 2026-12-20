import { createClient } from "@supabase/supabase-js";
import { accountEnabled, privateReply, sameOrigin, verifiedAccount } from "@/lib/reading-account";
import { beginReauth, clearReauth, hasReauth } from "@/lib/account-reauth";
import { authOrigin } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  if (!accountEnabled()) return privateReply({error:"계정 삭제 기능은 준비 중입니다."},503);
  if (!sameOrigin(request)) return privateReply({error:"올바르지 않은 요청입니다."},403);
  try {
    const account = await verifiedAccount();
    if (!account) return privateReply({error:"먼저 로그인해 주세요."},401);
    const body = await request.json();
    if (body.action === "reauth") {
      if (!account.user.email) return privateReply({error:"이메일을 확인할 수 없습니다."},400);
      const {error} = await account.supabase.auth.signInWithOtp({
        email:account.user.email,options:{shouldCreateUser:false,emailRedirectTo:new URL("/auth/callback",authOrigin()).href}
      });
      if (error) return privateReply({error:"인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요."},429);
      await beginReauth(account.user.id);
      return privateReply({sent:true});
    }
    if (body.action !== "delete" || body.confirmation !== "계정 삭제")
      return privateReply({error:"계정 삭제를 확인해 주세요."},400);
    if (!await hasReauth(account.user.id,account.accessToken))
      return privateReply({error:"인증 시간이 지났거나 인증이 필요합니다. 인증 메일을 다시 요청해 주세요."},403);
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {error} = await admin.auth.admin.deleteUser(account.user.id,false);
    if (error) return privateReply({error:"계정 삭제에 실패했습니다. 다시 시도해 주세요."},503);
    await clearReauth();
    await account.supabase.auth.signOut({scope:"local"}).catch(()=>{});
    return privateReply({deleted:true});
  } catch { return privateReply({error:"계정 삭제 요청을 처리하지 못했습니다."},503); }
}
