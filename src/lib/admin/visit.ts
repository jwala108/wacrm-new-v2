import { createClient } from '@/lib/supabase/client';

/** Every open tab of this browser shares one login, so all of them follow a switch. */
export const VISIT_KEY = 'crm-visit';

/** Everything on screen belongs to one account, so a switch loads the page anew. */
function go(path: string, preview?: 'owner') {
  localStorage.removeItem('crm-view');
  if (preview) sessionStorage.setItem('crm-preview', JSON.stringify(preview));
  else sessionStorage.removeItem('crm-preview');
  localStorage.setItem(VISIT_KEY, String(Date.now()));
  window.location.assign(path);
}

/** Opens a client's CRM in this login, at a page of it or as its owner sees it. False when it was refused. */
export async function openClient(accountId: string, { path = '/dashboard', preview }: { path?: string; preview?: 'owner' } = {}): Promise<boolean> {
  const { error } = await createClient().rpc('open_client', { p_account_id: accountId });
  if (error) return false;
  go(path, preview);
  return true;
}

export async function leaveClient(): Promise<boolean> {
  const { error } = await createClient().rpc('leave_client');
  if (error) return false;
  go('/admin');
  return true;
}
