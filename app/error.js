'use client';

import RouteError from '@/components/ui/RouteError';

/** Errors outside the app shell, such as the shell itself failing to load the session. */
export default function AppError({ error, retry }) {
  return <RouteError error={error} retry={retry} standalone />;
}
