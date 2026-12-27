'use client';

import RouteError from '@/components/ui/RouteError';

/** A screen inside the app shell threw while rendering: the menu stays, the screen shows this. */
export default function LmsError({ error, retry }) {
  return <RouteError error={error} retry={retry} />;
}
