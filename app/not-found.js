import Link from 'next/link';

export const metadata = { title: '페이지를 찾을 수 없습니다 · 학생 관리 시스템' };

/** Any address the app has no screen for. */
export default function NotFound() {
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="card route-error">
          <h1>페이지를 찾을 수 없습니다</h1>
          <p className="muted">주소가 바뀌었거나 없는 화면입니다.</p>
          <div className="route-error-actions">
            <Link className="btn" href="/today">오늘 화면으로</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
