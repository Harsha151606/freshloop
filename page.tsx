import { createClient } from '@/utils/supabase/server'
import { cookies } from 'next/headers'

export default async function Page() {
  const cookieStore = await cookies()
  const supabase = createClient(cookieStore)

  if (!supabase) return <p>Account storage is not configured.</p>;
  const { data: todos } = await supabase.from('todos').select()

  return (
    <ul>
      {todos?.map((todo: { id: string | number; name: string }) => (
        <li key={todo.id}>{todo.name}</li>
      ))}
    </ul>
  )
}
