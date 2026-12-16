# S1 이메일 로그인 설정

1. Supabase 대시보드에서 **Authentication → Providers → Email**을 열고 이메일 로그인을 활성화합니다. 새 계정도 링크로 가입할 수 있도록 신규 가입을 허용합니다.
2. **Authentication → URL Configuration**에서 앱 주소를 Site URL에 넣습니다. Redirect URLs에 운영 앱의 `https://huddling-vertical.vercel.app/auth/callback`을 추가합니다. 로컬이나 프리뷰에서는 테스트하는 주소의 `/auth/callback`도 정확히 추가합니다.
3. **Authentication → Emails**에서 **Magic Link**와 **Confirm signup**에 `{{ .ConfirmationURL }}`을 사용하는 링크가 있는지 확인합니다.
4. 로컬은 `.env.local`에 기존 Supabase URL과 publishable key를 사용합니다. 포트가 3000이 아니면 `AUTH_APP_URL`에 브라우저에서 여는 주소를 지정합니다. Vercel은 기존 Supabase 환경변수를 사용합니다. 배포의 기본 주소와 실제 테스트 주소가 다르면 해당 환경의 `AUTH_APP_URL`을 테스트 주소로 맞춥니다.
5. 로그아웃 상태에서 홈의 **읽기 시작하기**로 테스트 글을 엽니다. 이어서 `/login`에서 테스트 이메일을 입력하고 메일 링크를 요청한 동일 브라우저에서 엽니다. 이메일과 로그인 상태가 표시되는지, 로그아웃한 뒤 다시 로그인 폼이 보이는지 확인합니다.

Supabase Auth가 `auth.users`와 `auth.sessions`를 관리합니다. 따로 실행할 SQL은 없습니다. 기본 메일 서버는 프로젝트 팀 이메일로 발송이 제한될 수 있으므로 테스트가 막히면 Supabase의 메일 발송 설정을 확인합니다.
