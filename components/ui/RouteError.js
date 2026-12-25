'use client';

import { useEffect } from 'react';

/**
 * What an error.js boundary shows when a screen throws while rendering. `retry` (from Next.js) fetches
 * and renders the screen again. The error's own text is not shown: for a server error Next.js replaces
 * it with a generic sentence in production, so only its digest, which matches the server log, is useful.
 */
export default function RouteError({ error, retry, standalone }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error && typeof error === 'object' && error.digest ? String(error.digest) : '';
  const body = (
    <div className="card route-error" role="alert">
      <h1>이 화면을 표시하지 못했습니다</h1>
      <p className="muted">잠시 뒤에 다시 시도해 주세요. 저장을 마친 기록은 그대로 있습니다.</p>
      <div className="route-error-actions">
        <button type="button" className="btn" onClick={() => retry()}>다시 시도</button>
        <a className="btn secondary" href="/today">오늘 화면으로</a>
      </div>
      {digest ? <p className="muted">오류 번호: {digest}</p> : null}
    </div>
  );
  return standalone ? <div className="login-wrap"><div className="login-card">{body}</div></div> : body;
}
