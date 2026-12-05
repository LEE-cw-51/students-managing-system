'use client';

import { useState } from 'react';
import Modal, { ModalCancel } from '@/components/ui/Modal';
import Field from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';

// Same phrase as lib/workspace-data.js WORKSPACE_DELETE_PHRASE; the server checks it again.
const DELETE_PHRASE = '작업공간 영구 삭제';

const DOWNLOADS = [
  { label: '전체 (JSON)', body: { format: 'json' } },
  { label: '학생 (CSV)', body: { format: 'csv', table: 'students' } },
  { label: '반 (CSV)', body: { format: 'csv', table: 'classes' } },
  { label: '반 배정 (CSV)', body: { format: 'csv', table: 'class_members' } },
  { label: '수업 기록 (CSV)', body: { format: 'csv', table: 'lessons' } },
  { label: '상담일지 (CSV)', body: { format: 'csv', table: 'counseling_notes' } }
];

async function download(body) {
  const res = await fetch('/api/workspace/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('로그인이 필요합니다.');
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error((err && err.error) || '내려받지 못했습니다.');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name ? name[1] : 'lms-export';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function DeleteWorkspaceModal({ onClose }) {
  const toast = useToast();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/workspace/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: typed.trim() })
      });
      const body = await res.json().catch(() => null);
      if (!body || !body.ok) throw new Error((body && body.error) || '삭제하지 못했습니다.');
      window.location.href = '/login';
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };
  return (
    <Modal title="작업공간 영구 삭제" onClose={onClose}
      footer={(
        <>
          <ModalCancel />
          <button type="button" className="btn danger" disabled={typed.trim() !== DELETE_PHRASE || busy} onClick={run}>{busy ? '삭제 중…' : '모든 데이터 영구 삭제'}</button>
        </>
      )}>
      <div className="stack-sm">
        <p className="confirm-message">
          이 작업공간의 <strong>모든 데이터</strong>(학생, 반, 수업·출결, 숙제, 상담일지, 보고서, AI 비서 대화, Claude 연결)가 영구 삭제되고, 이 작업공간에 속한 모든 계정이 접근할 수 없게 됩니다.
          <strong> 복구할 수 없습니다.</strong>
        </p>
        <p className="hint" style={{ margin: 0 }}>
          먼저 위에서 데이터를 내려받아 두세요. 삭제 사실(누가 언제 삭제했는지)만 감사 기록에 남고, 이름과 상담 내용은 남지 않습니다.
        </p>
        <Field label={`확인을 위해 “${DELETE_PHRASE}”를 그대로 입력해 주세요`}>
          {(id) => <input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}
        </Field>
      </div>
    </Modal>
  );
}

/** 설정 > 데이터 관리: owner-only download and deletion of the whole workspace. */
export default function DataManagement({ owner }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [deleting, setDeleting] = useState(false);

  const run = async (item) => {
    setBusy(item.label);
    try {
      await download(item.body);
      toast('내려받았습니다.');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <div className="st-head"><h2>데이터 관리</h2></div>
      {owner ? (
        <div className="stack-sm">
          <p className="st-hint">내 작업공간의 데이터를 파일로 내려받습니다. 내려받은 파일에는 학생 개인정보가 들어 있으니 안전한 곳에 보관하세요. 내려받은 기록은 감사 기록에 남습니다.</p>
          <div className="cluster">
            {DOWNLOADS.map((d) => (
              <button key={d.label} type="button" className="btn secondary" disabled={!!busy} onClick={() => run(d)}>{busy === d.label ? '준비 중…' : d.label}</button>
            ))}
          </div>
          <div className="st-promote">
            <span className="st-hint" style={{ margin: 0, flex: '1 1 260px' }}>서비스 이용을 끝낼 때 작업공간의 모든 데이터를 삭제합니다. 자동으로 삭제되는 데이터는 없고, 이 버튼을 눌러야만 삭제됩니다.</span>
            <button type="button" className="btn secondary" onClick={() => setDeleting(true)}>작업공간 삭제…</button>
          </div>
        </div>
      ) : (
        <p className="st-hint" style={{ margin: 0 }}>데이터 내려받기와 작업공간 삭제는 작업공간 소유자만 할 수 있습니다.</p>
      )}
      {deleting ? <DeleteWorkspaceModal onClose={() => setDeleting(false)} /> : null}
    </section>
  );
}
