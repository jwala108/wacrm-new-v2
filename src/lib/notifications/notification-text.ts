import type { Notification } from '@/types';
import { rupees, wholeRupees } from '@/lib/billing/spend';
import type { Translate } from '@/lib/i18n/translate';

/** News about a Facebook Page and its lead forms: opens the settings of the Pages. */
const PAGE_NEWS = {
  leads_stopped: 'leadsStoppedTitle',
  leads_quiet: 'leadsQuietTitle',
  lead_failed: 'leadFailedTitle',
  form_new: 'formNewTitle',
} as const;

export const isPageNews = (type: Notification['type']): type is keyof typeof PAGE_NEWS => type in PAGE_NEWS;

/** Localize system notifications without rewriting stored text or personal names. */
export function notificationText(
  notification: Pick<Notification, 'type' | 'title' | 'body' | 'ad_alert' | 'whatsapp_alert' | 'template_alert' | 'spend_alert'>,
  names: { actor?: string | null; contact?: string | null },
  t: Translate
): { title: string; body: string | undefined } {
  if (
    notification.type === 'ai_handover' ||
    notification.type === 'ai_failed'
  ) {
    const key = notification.type === 'ai_handover' ? 'handover' : 'failed';
    return {
      title: t(`${key}Title`),
      body: t(`${key}Body`, { contact: names.contact || t('unknownContact') }),
    };
  }
  if (notification.type === 'task_due' || notification.type === 'task_assigned') {
    const contact = names.contact || t('unknownContact');
    return {
      title: t(notification.type === 'task_due' ? 'taskDueTitle' : 'taskAssignedTitle'),
      body: notification.body ? `${contact}: ${notification.body}` : contact,
    };
  }
  if (isPageNews(notification.type)) {
    // Set by the server, see refreshForms().
    const off = notification.title === 'New form in Meta, still off';
    return { title: t(off ? 'formNewOffTitle' : PAGE_NEWS[notification.type]), body: notification.body };
  }
  if (notification.type === 'leads_unmessaged') {
    return { title: t('unmessagedTitle'), body: t('unmessagedBody', { count: Number(notification.body) || 1 }) };
  }
  if (notification.type === 'features_changed') {
    const { on, off } = JSON.parse(notification.body || '{"on":[],"off":[]}') as { on: string[]; off: string[] };
    return { title: t('featuresTitle'), body: t('featuresBody', { on: on.length, off: off.length }) };
  }
  if (notification.type === 'message_failed') {
    return { title: t('messageFailedTitle', { contact: names.contact || t('unknownContact') }), body: notification.body };
  }
  if (notification.whatsapp_alert) {
    return {
      // An agency hears it with the name of its client in `body`.
      title: `${notification.body ? `${notification.body}: ` : ''}${t(notification.whatsapp_alert === 'back' ? 'whatsappBackTitle' : 'whatsappStoppedTitle')}`,
      body: t(`whatsappAlert.${notification.whatsapp_alert}`),
    };
  }
  if (notification.ad_alert) {
    return { title: t(`adAlert.${notification.ad_alert}`), body: notification.body };
  }
  if (notification.template_alert) {
    return { title: t(`templateAlert.${notification.template_alert}`), body: notification.body?.replaceAll('_', ' ') };
  }
  if (notification.spend_alert === 'bill') {
    const { due } = JSON.parse(notification.body || '{}') as { due: number };
    return { title: t('spendAlert.bill'), body: t('spendAlert.billText', { amount: rupees(due) }) };
  }
  if (notification.spend_alert) {
    const { percent, spent, limit, stopped } = JSON.parse(notification.body || '{}') as { percent: number; spent: number; limit: number; stopped: boolean };
    const part = notification.spend_alert;
    return {
      title: t(`spendAlert.${part}`, { percent }),
      body: `${t('spendAlert.spent', { spent: wholeRupees(spent), limit: wholeRupees(limit) })}${stopped ? ` ${t(part === 'ai' ? 'spendAlert.aiStopped' : 'spendAlert.whatsappStopped')}` : ''}`,
    };
  }
  if (notification.type === 'needs_you') {
    // One lead, with the reason in `body`; or the daily count of them.
    return {
      title: t('needsYouTitle'),
      body: names.contact
        ? t('needsYouBody', { contact: names.contact })
        : t('needsYouCount', { count: Number(notification.body) || 1 }),
    };
  }
  if (notification.type === 'lead_given') {
    // Set by the database: several leads at once, `body` is how many.
    if (notification.title === 'New leads for you') {
      return {
        title: t('leadsGivenTitle'),
        body: t('leadsGivenBody', { count: Number(notification.body) || 1 }),
      };
    }
    // Also set by the database, see add_form_lead().
    if (notification.title === 'New lead from a form') {
      return { title: t('formLeadTitle'), body: notification.body };
    }
    return { title: t('leadGivenTitle'), body: notification.body };
  }
  if (notification.type === 'lead_waiting') {
    return {
      title: t('leadWaitingTitle'),
      body: t('leadWaitingBody', {
        contact: names.contact || t('unknownContact'),
        minutes: Number(notification.body) || 0,
      }),
    };
  }
  if (notification.type === 'hot_lead') {
    return {
      title: t('hotLeadTitle'),
      body: t('hotLeadBody', {
        contact: names.contact || t('unknownContact'),
        score: notification.body ?? '',
      }),
    };
  }
  if (notification.type === 'lead_transfer_ask' || notification.type === 'lead_transfer_no') {
    const contact = names.contact || t('unknownContact');
    return {
      title: t(notification.type === 'lead_transfer_ask' ? 'transferAskTitle' : 'transferNoTitle'),
      body: notification.body ? `${contact}: ${notification.body}` : contact,
    };
  }
  if (notification.type === 'drip_problem') {
    return { title: t('dripProblemTitle'), body: notification.body };
  }
  if (notification.type === 'store_order' || notification.type === 'store_paid') {
    return { title: t(notification.type === 'store_order' ? 'storeOrderTitle' : 'storePaidTitle', { number: notification.title }), body: notification.body };
  }
  if (notification.type === 'store_problem') {
    return { title: t('storeProblemTitle'), body: t('storeProblemBody', { name: notification.title, status: notification.body ?? '' }) };
  }
  if (notification.type === 'first_reply_problem') {
    return { title: t('firstReplyProblemTitle'), body: notification.body };
  }
  return {
    title: t('assignedTitle'),
    body: t('assignedBody', {
      actor: names.actor || t('unknownActor'),
      contact: names.contact || t('unknownContact'),
    }),
  };
}
