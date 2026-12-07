'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { PageSkeleton } from '@/components/ui/Feedback';

/** Bookmarks to the old period planner land on the 시험대비 class list. */
export default function PeriodPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/classes?kind=시험대비');
  }, [router]);
  return <PageSkeleton />;
}
