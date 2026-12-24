import { requireRole } from '@/lib/server-auth';

export default async function RoleLayout({ children }: { children: React.ReactNode }) {
  await requireRole('recipient');
  return children;
}
