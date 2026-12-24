import { AuthProvider } from '@/lib/auth-context';
import { getServerProfile, signOutAction } from '@/lib/server-auth';
import { demoEnabled } from '@/utils/supabase/config';
import DashboardShell from './dashboard-shell';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const profile = await getServerProfile();
  if (!profile && !demoEnabled) {
    return (
      <main className="p-10 text-center">
        <h1 className="text-xl font-semibold">Your account profile is unavailable</h1>
        <p className="my-4">Try again later or contact your administrator.</p>
        <form action={signOutAction}>
          <button className="underline">Sign out</button>
        </form>
      </main>
    );
  }
  return (
    <AuthProvider key={profile?.id} profile={profile}>
      <DashboardShell>{children}</DashboardShell>
    </AuthProvider>
  );
}
