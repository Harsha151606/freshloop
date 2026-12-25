import { connection } from 'next/server';
import { configured, demoEnabled } from '@/utils/supabase/config';
import Link from 'next/link';

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  if (configured) {
    await connection();
    const inbox = process.env.FRESHLOOP_LOCAL_INBOX;
    if (process.env.NODE_ENV === 'development' && inbox && /^http:\/\/127\.0\.0\.1:\d+$/.test(inbox)) {
      return (
        <>
          <aside className="bg-forest-50 p-3 text-center text-sm text-forest-800">
            Local accounts are separate from the live site. Use a test password.{' '}
            <a href={inbox} target="_blank" rel="noreferrer" className="font-semibold underline">
              Open local inbox
            </a>{' '}
            for confirmation and reset links in this browser.
          </aside>
          {children}
        </>
      );
    }
    return children;
  }
  return (
    <main className="mx-auto max-w-md space-y-4 p-8 text-center">
      <h1 className="text-2xl font-semibold">Account access is unavailable</h1>
      {demoEnabled ? (
        <>
          <p>Demo mode uses sample profiles. Sign-in and registration require Supabase.</p>
          {process.env.NODE_ENV === 'development' && (
            <p>
              Stop the demo and run <code>npm run dev:local</code> to use local accounts.
            </p>
          )}
          <Link href="/demo" className="underline">
            Explore the demo workspace
          </Link>
        </>
      ) : (
        <p>Please contact the site administrator.</p>
      )}
    </main>
  );
}
