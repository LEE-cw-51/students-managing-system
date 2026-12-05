'use client';

import { useEffect, useState } from 'react';
import { RecoveryCodes, SecretSetup, twoFactorFetch } from './TwoFactorParts';

const ENDPOINT = '/api/login/two-factor';

/**
 * Second login step after a correct password. step 'verify': the authenticator code or a recovery
 * code. step 'enroll': an admin who must set up 2FA first (REQUIRE_ADMIN_2FA) scans the new secret,
 * types its first code, and sees the recovery codes before going on to `next`.
 */
export default function TwoFactorLogin({ step, next }) {
  const enroll = step === 'enroll';
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState(null);
  const target = next || '/';

  useEffect(() => {
    if (!enroll) return;
    twoFactorFetch(ENDPOINT, { action: 'setup' }).then(setSetup, (e) => {
      if (e.code === 'EXPIRED') setExpired(true);
      setError(e.message);
    });
  }, [enroll]);

  const submit = async (e) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('인증 코드를 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await twoFactorFetch(ENDPOINT, { code: code.trim() });
      if (data && data.recovery_codes) setCodes(data.recovery_codes);
      else window.location.assign(target);
    } catch (err) {
      if (err.code === 'EXPIRED') setExpired(true);
      setError(err.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (codes) {
    return (
      <div className="stack-sm">
        <h2 className="oauth-title">2단계 인증을 켰습니다</h2>
        <RecoveryCodes codes={codes} />
        <button type="button" className="btn tf-continue" onClick={() => window.location.assign(target)}>복구 코드를 적어 두었습니다 · 계속</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="oauth-title">{enroll ? '2단계 인증 설정' : '2단계 인증'}</h2>
      {enroll ? (
        <p className="muted tf-lead">관리자 계정은 2단계 인증을 설정해야 로그인할 수 있습니다.</p>
      ) : (
        <p className="muted tf-lead">인증 앱에 나온 6자리 코드를 입력하세요. 휴대폰이 없으면 복구 코드를 입력합니다.</p>
      )}
      {error ? <div className="login-error" role="alert">{error}</div> : null}
      {expired ? (
        <a className="btn" href={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}>다시 로그인</a>
      ) : (
        <>
          {enroll ? (setup ? <SecretSetup secret={setup.secret} uri={setup.uri} /> : <p className="muted">설정 키를 만드는 중…</p>) : null}
          <div className="field">
            <label htmlFor="tf-code">{enroll ? '인증 앱의 6자리 코드' : '인증 코드 또는 복구 코드'}</label>
            <input id="tf-code" name="code" value={code} onChange={(e) => setCode(e.target.value)}
              inputMode={enroll ? 'numeric' : 'text'} autoComplete="one-time-code" autoFocus maxLength={32}
              spellCheck={false} autoCapitalize="off" required />
          </div>
          <button className="btn" type="submit" disabled={busy || (enroll && !setup)}>{busy ? '확인 중…' : '확인'}</button>
          <p className="hint tf-back"><a href="/login">다른 계정으로 로그인</a></p>
        </>
      )}
    </form>
  );
}
