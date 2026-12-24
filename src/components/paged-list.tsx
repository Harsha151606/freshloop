'use client';

import { useState, type ReactNode } from 'react';

// Children only render the visible page, even for long account histories.
export function PagedList<T>({
  items,
  size,
  label,
  children,
}: {
  items: T[];
  size: number;
  label: string;
  children: (page: T[]) => ReactNode;
}) {
  const [requested, setRequested] = useState(0);
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const page = Math.min(last, requested);
  const start = page * size;
  const end = Math.min(start + size, items.length);
  const button = 'px-3 py-2 text-forest-700 font-semibold disabled:opacity-40 hover:underline';
  return (
    <>
      {children(items.slice(start, end))}
      {last > 0 && (
        <nav aria-label={label} className="flex items-center justify-between gap-2 py-2 text-xs">
          <button
            type="button"
            className={button}
            disabled={page === 0}
            onClick={() => setRequested(page - 1)}
          >
            Previous
          </button>
          <span aria-live="polite" className="tabular-nums text-text-secondary">
            {start + 1}–{end} of {items.length}
          </span>
          <button
            type="button"
            className={button}
            disabled={page === last}
            onClick={() => setRequested(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}
