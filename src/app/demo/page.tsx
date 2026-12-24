import { notFound } from 'next/navigation';
import { demoEnabled } from '@/utils/supabase/config';
import Personas from './personas';

export default function DemoPage() {
  if (!demoEnabled) notFound();
  return <Personas />;
}
