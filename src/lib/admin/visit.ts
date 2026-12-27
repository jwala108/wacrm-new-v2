import { createClient } from '@/lib/supabase/client';

/** Every open tab of this browser shares one login, so all of them follow a switch. */
export const VISIT_KEY = 'crm-visit';

/** Everything on screen belongs to one account, so a switch loads the page anew. */
function go(path: string) {
  localStorage.setItem(VISIT_KEY, String(Date.now()));
  window.location.assign(path);
}

/** Opens a client's CRM in this login. False when it was refused. */
export async function openClient(accountId: string): Promise<boolean> {
  const { error } = await createClient().rpc('open_client', { p_account_id: accountId });
  if (error) return false;
  go('/dashboard');
  return true;
}

export async function leaveClient(): Promise<boolean> {
  const { error } = await createClient().rpc('leave_client');
  if (error) return false;
  go('/admin');
  return true;
}
