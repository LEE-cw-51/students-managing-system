'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Modal, { ModalCancel } from '@/components/ui/Modal';
import Field from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useBoot } from '@/components/shell/AppShell';
import { api } from '@/lib/client-api';

/**
 * 학생 완전 파기: removes the student and every row about them. The teacher must type the student's
 * name; the server checks it again (purgeStudent confirm_name). Normal 퇴원 처리 keeps the rows.
 */
export default function PurgeStudentDialog({ student, onClose }) {
  const router = useRouter();
  const boot = useBoot();
  const toast = useToast();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === String(student.name || '').trim() && typed.trim() !== '';

  const run = async () => {
    setBusy(true);
    try {
      await api('purgeStudent', { student_id: student.student_id, confirm_name: typed.trim() });
      toast('학생의 모든 기록을 완전히 파기했습니다.');
      boot.refresh();
      router.replace('/students');
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal title="학생 완전 파기" onClose={onClose}
      footer={(
        <>
          <ModalCancel />
          <button type="button" className="btn danger" disabled={!matches || busy} onClick={run}>{busy ? '파기 중…' : '완전 파기'}</button>
        </>
      )}>
      <div className="stack-sm">
        <p className="confirm-message">
          <strong>{student.name}</strong> 학생의 모든 기록을 영구 삭제합니다: 반 배정, 수업·출결, 숙제 확인, 상담일지, 할 일, 월간 보고서, 이 학생이 나오는 AI 비서 대화.
          삭제한 기록은 <strong>복구할 수 없습니다</strong>.
        </p>
        <p className="hint" style={{ margin: 0 }}>
          기록을 남기고 상태만 바꾸려면 ‘정보 수정’에서 상태를 ‘퇴원’으로 바꾸세요. 완전 파기를 하면 학생 번호와 파기 시각만 감사 기록에 남고, 이름과 내용은 남지 않습니다.
        </p>
        <Field label="확인을 위해 학생 이름을 그대로 입력해 주세요" hint={`입력할 이름: ${student.name}`}>
          {(id) => <input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}
        </Field>
      </div>
    </Modal>
  );
}
