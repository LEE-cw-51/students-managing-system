'use client';

import { useEffect, useState } from 'react';
import { ApiError } from './client-api';

async function request(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new ApiError('서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
  }
  if (res.status === 401) {
    window.location.href = '/login';
    throw new ApiError('로그인이 필요합니다.');
  }
  const body = await res.json().catch(() => null);
  if (!body) throw new ApiError('서버 응답을 읽을 수 없습니다.');
  if (!body.ok) throw new ApiError(body.error || '요청을 처리하지 못했습니다.');
  return body.data;
}

/** The material list: { enabled, documents }. */
export function fetchCatalog({ refresh = false } = {}) {
  return request('/api/materials/catalog' + (refresh ? '?refresh=1' : ''));
}

export function materialFileUrl(docId, fileKey) {
  return `/api/materials/file?doc=${encodeURIComponent(docId)}&file=${encodeURIComponent(fileKey)}`;
}

/** Whether this workspace has materials. False until known, so screens without them never flash. */
export function useMaterialsEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    request('/api/materials/catalog?probe=1')
      .then((data) => { if (alive) setEnabled(!!data.enabled); })
      .catch((e) => console.error('materials probe failed', e.message));
    return () => { alive = false; };
  }, []);
  return enabled;
}
