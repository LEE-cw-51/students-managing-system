'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/client-api';

/** JSON POST (or GET without body) to a 2FA route. Throws ApiError with the server message and code. */
export async function twoFactorFetch(url, body) {
  let res;
  try {
    res = await fetch(url, body === undefined
      ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    throw new ApiError('서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new ApiError('서버 응답을 읽을 수 없습니다.');
  if (!data.ok) throw new ApiError(data.error || '요청을 처리하지 못했습니다.', data.code || (res.status === 401 ? 'UNAUTHORIZED' : ''));
  return data.data;
}

function copyText(text) {
  return navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
}

/** The new secret: a link authenticator apps open (otpauth://) and the key to type in by hand. */
export function SecretSetup({ secret, uri }) {
  const [copied, setCopied] = useState('');
  const grouped = String(secret || '').replace(/(.{4})/g, '$1 ').trim();
  const copy = () => copyText(secret).then(() => setCopied('설정 키를 복사했습니다.'), () => setCopied('복사하지 못했습니다. 키를 직접 선택해 주세요.'));
  return (
    <div className="tf-setup">
      <ol className="tf-steps">
        <li>휴대폰에 인증 앱(Google Authenticator, Microsoft Authenticator 등)을 설치합니다.</li>
        <li>휴대폰에서 이 화면을 보고 있다면 아래 링크를 누르고, 아니라면 앱에서 <strong>설정 키 입력</strong>을 골라 키를 넣습니다.</li>
        <li>앱에 나온 6자리 코드를 아래에 입력합니다.</li>
      </ol>
      <div className="field">
        <span className="tf-label">설정 키</span>
        <div className="tf-secret-row">
          <code className="tf-secret" aria-label="설정 키">{grouped}</code>
          <button type="button" className="btn secondary sm" onClick={copy}>복사</button>
        </div>
        {copied ? <span className="hint" role="status">{copied}</span> : <span className="hint">시간 기준(TOTP), 6자리, 30초</span>}
      </div>
      <p className="tf-uri"><a href={uri}>인증 앱에서 열기</a></p>
      <details className="tf-uri-raw">
        <summary>QR 코드 생성기에 넣을 주소</summary>
        <code>{uri}</code>
      </details>
    </div>
  );
}

/** One-time recovery codes, shown once right after they are made. */
export function RecoveryCodes({ codes }) {
  const [copied, setCopied] = useState('');
  const text = (codes || []).join('\n');
  const copy = () => copyText(text).then(() => setCopied('복구 코드를 복사했습니다.'), () => setCopied('복사하지 못했습니다. 코드를 직접 적어 두세요.'));
  return (
    <div className="tf-recovery">
      <p className="tf-warn" role="note">
        휴대폰을 잃어버렸을 때 쓰는 복구 코드입니다. <strong>지금 한 번만 보여 드립니다.</strong> 안전한 곳에 적어 두세요. 코드마다 한 번씩만 쓸 수 있습니다.
      </p>
      <ul className="tf-codes" aria-label="복구 코드">
        {(codes || []).map((c) => <li key={c}><code>{c}</code></li>)}
      </ul>
      <div className="cluster">
        <button type="button" className="btn secondary sm" onClick={copy}>복구 코드 복사</button>
        {copied ? <span className="hint" role="status">{copied}</span> : null}
      </div>
    </div>
  );
}
