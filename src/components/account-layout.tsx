import { connection } from 'next/server';
import { configured, demoEnabled } from '@/utils/supabase/config';
import Link from 'next/link';

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  if (configured) {
    await connection();
    return children;
  }
  return (
    <main className="mx-auto max-w-md space-y-4 p-8 text-center">
      <h1 className="text-2xl font-semibold">Account access is unavailable</h1>
      {demoEnabled ? (
        <Link href="/demo" className="underline">
          Explore the demo workspace
        </Link>
      ) : (
        <p>Please contact the site administrator.</p>
      )}
    </main>
  );
}
