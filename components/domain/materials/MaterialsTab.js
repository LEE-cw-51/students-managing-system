'use client';

import { useState } from 'react';
import { Async, EmptyState } from '@/components/ui/Feedback';
import { api, useApi } from '@/lib/client-api';
import { fetchCatalog, materialFileUrl } from '@/lib/materials-client';
import LMS from '../../../src/00_Core.js';

/** An exam-prep class has its target school; other classes use their students' schools. */
function classSchoolKeys(cls, students) {
  const keys = cls.class_type === '시험대비' && cls.target_school
    ? [LMS.schoolGroupKey(cls.target_school, cls.target_grade)]
    : students.map((s) => LMS.schoolGroupKey(s.school, s.grade));
  return new Set(keys.filter(Boolean));
}

/** A key without a grade (target grade left empty) matches every grade of that school. */
function matches(doc, keys) {
  const key = LMS.schoolGroupKey(doc.school, doc.grade);
  return keys.has(key) || keys.has(key.split('|')[0] + '|');
}

const newestFirst = (a, b) => b.year - a.year || b.semester - a.semester
  || a.school.localeCompare(b.school, 'ko') || a.title.localeCompare(b.title, 'ko', { numeric: true });

function DocumentTable({ documents }) {
  return (
    <div className="table-wrap">
      <table className="data-table stack-mobile">
        <thead><tr><th>자료</th><th>종류</th><th className="num">문항</th><th>PDF</th></tr></thead>
        <tbody>
          {documents.map((d) => (
            <tr key={d.id}>
              <td className="primary">{d.title}</td>
              <td data-label="종류" className="mat-kind">{d.kind}</td>
              <td data-label="문항" className="num">{d.question_count}</td>
              <td data-label="PDF">
                <span className="cluster">
                  {d.files.map((f) => (
                    <a key={f.key} href={materialFileUrl(d.id, f.key)} target="_blank" rel="noopener noreferrer">{f.label}</a>
                  ))}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function MaterialsTab({ cls }) {
  const [showAll, setShowAll] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const catalog = useApi(() => fetchCatalog({ refresh: refresh > 0 }), [refresh]);
  const members = useApi(() => api('getClassMembers', cls.class_id), [cls.class_id]);

  return (
    <Async state={members}>
      {(m) => (
        <Async state={catalog}>
          {(data) => {
            const keys = classSchoolKeys(cls, m.current);
            const documents = (data.documents || [])
              .filter((d) => showAll || matches(d, keys))
              .sort(newestFirst);
            return (
              <div className="stack">
                <div className="split">
                  <label className="check-label">
                    <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> 다른 학교 자료까지 전체 보기
                  </label>
                  <button type="button" className="btn secondary sm" disabled={catalog.loading} onClick={() => setRefresh((n) => n + 1)}>
                    {catalog.loading ? '불러오는 중…' : '새로고침'}
                  </button>
                </div>
                {documents.length ? <DocumentTable documents={documents} /> : (
                  <div className="card">
                    <EmptyState title="이 반 학교의 자료가 없습니다">전체 보기를 켜면 다른 학교 자료도 볼 수 있습니다.</EmptyState>
                  </div>
                )}
              </div>
            );
          }}
        </Async>
      )}
    </Async>
  );
}
