'use client';

import { useState } from 'react';
import { Async } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useApi } from '@/lib/client-api';
import { RecoveryCodes, SecretSetup, twoFactorFetch } from './TwoFactorParts';

const ENDPOINT = '/api/account/two-factor';

function CodeForm({ label, submitLabel, busy, onSubmit, onCancel, numeric = false }) {
  const [code, setCode] = useState('');
  const submit = (e) => {
    e.preventDefault();
    if (code.trim()) onSubmit(code.trim(), () => setCode(''));
  };
  return (
    <form className="cluster tf-code-form" onSubmit={submit} noValidate>
      <div className="field" style={{ flex: '1 1 200px', margin: 0 }}>
        <label htmlFor="tf-settings-code">{label}</label>
        <input id="tf-settings-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code"
          inputMode={numeric ? 'numeric' : 'text'} maxLength={32} spellCheck={false} autoCapitalize="off" autoFocus />
      </div>
      <span className="cluster" style={{ alignSelf: 'flex-end' }}>
        {onCancel ? <button type="button" className="btn secondary" onClick={onCancel} disabled={busy}>취소</button> : null}
        <button type="submit" className="btn" disabled={busy || !code.trim()}>{busy ? '확인 중…' : submitLabel}</button>
      </span>
    </form>
  );
}

/** Settings card: turn 2FA on (secret, first code, recovery codes), make new recovery codes, turn it off. */
export default function TwoFactorCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const state = useApi(() => twoFactorFetch(ENDPOINT), []);
  const [setup, setSetup] = useState(null);
  const [mode, setMode] = useState('');
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn) => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      toast(e.message, 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => {
    setCodes(null);
    setSetup(await twoFactorFetch(ENDPOINT, { action: 'setup' }));
  });

  const enable = (code, clear) => run(async () => {
    try {
      const data = await twoFactorFetch(ENDPOINT, { action: 'enable', code });
      setSetup(null);
      setCodes(data.recovery_codes);
      toast('2단계 인증을 켰습니다.');
      state.reload();
    } finally {
      clear();
    }
  });

  const withCode = (action) => (code, clear) => run(async () => {
    try {
      const data = await twoFactorFetch(ENDPOINT, { action, code });
      setMode('');
      if (action === 'recovery') {
        setCodes(data.recovery_codes);
        toast('복구 코드를 새로 만들었습니다. 이전 코드는 쓸 수 없습니다.');
      } else {
        setCodes(null);
        toast('2단계 인증을 껐습니다.');
      }
      state.reload();
    } finally {
      clear();
    }
  });

  const askDisable = async () => {
    const ok = await confirm({
      title: '2단계 인증 끄기',
      message: '끄면 비밀번호만으로 로그인할 수 있게 됩니다. 남은 복구 코드도 모두 지워집니다.',
      confirmLabel: '계속',
      danger: true
    });
    if (ok) setMode('disable');
  };

  return (
    <section className="card">
      <div className="st-head"><h2>2단계 인증</h2></div>
      <p className="st-hint">로그인할 때 비밀번호 다음에 휴대폰 인증 앱의 6자리 코드를 한 번 더 확인합니다. 비밀번호가 새어 나가도 다른 사람이 들어올 수 없습니다.</p>
      <Async state={state}>
        {(s) => (
          <div className="stack-sm">
            <div className="cluster">
              {s.enabled ? <span className="tag ok">사용 중</span> : <span className="tag muted">꺼짐</span>}
              {s.enabled ? <span className="st-hint" style={{ margin: 0 }}>남은 복구 코드 {s.recovery_left}개</span> : null}
              {s.required ? <span className="tag warn">관리자 필수</span> : null}
            </div>
            {!s.enabled && s.required ? (
              <p className="tf-warn" role="note">관리자 계정은 2단계 인증이 필수입니다. 켜지 않으면 다음 로그인 때 설정 화면이 먼저 나옵니다.</p>
            ) : null}

            {codes ? <RecoveryCodes codes={codes} /> : null}

            {!s.enabled && !setup ? (
              <div><button type="button" className="btn" disabled={busy} onClick={start}>{busy ? '준비 중…' : '2단계 인증 켜기'}</button></div>
            ) : null}
            {!s.enabled && setup ? (
              <>
                <SecretSetup secret={setup.secret} uri={setup.uri} />
                <CodeForm label="인증 앱의 6자리 코드" submitLabel="확인하고 켜기" numeric busy={busy} onSubmit={enable} onCancel={() => setSetup(null)} />
              </>
            ) : null}

            {s.enabled && !mode ? (
              <div className="cluster">
                <button type="button" className="btn secondary" disabled={busy} onClick={() => setMode('recovery')}>복구 코드 새로 만들기</button>
                <button type="button" className="btn secondary" disabled={busy || s.required} onClick={askDisable}
                  title={s.required ? '관리자 계정은 2단계 인증을 끌 수 없습니다.' : undefined}>2단계 인증 끄기</button>
              </div>
            ) : null}
            {s.enabled && mode ? (
              <CodeForm
                label={mode === 'recovery' ? '새 복구 코드를 만들려면 인증 코드 또는 복구 코드 입력' : '끄려면 인증 코드 또는 복구 코드 입력'}
                submitLabel={mode === 'recovery' ? '새로 만들기' : '끄기'}
                busy={busy} onSubmit={withCode(mode)} onCancel={() => setMode('')} />
            ) : null}
          </div>
        )}
      </Async>
    </section>
  );
}
