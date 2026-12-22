import type { TFunction } from 'i18next';
import { isSupportedChannelType } from '@/types/channel';
import type { CronJob } from '@/types/cron';

export function channelName(id: string, t: TFunction<'cron'>): string {
  return isSupportedChannelType(id) ? t(`channels:meta.${id}.name`) : id;
}

export function deliveryDestination(job: CronJob, t: TFunction<'cron'>): string {
  const delivery = job.delivery;
  if (delivery?.mode === 'webhook') return t('dialog.deliveryModeWebhook');
  if (delivery?.mode !== 'announce') return '';
  const channel = delivery.channel ? channelName(delivery.channel, t) : t('dialog.deliveryModeAnnounce');
  return delivery.to ? `${channel} · ${delivery.to}` : channel;
}

export function runConfirmation(job: CronJob, t: TFunction<'cron'>): string {
  const target = deliveryDestination(job, t);
  if (!target) return t(job.enabled ? 'card.runLocal' : 'card.runPausedLocal');
  return t(job.enabled ? 'card.runNowConfirmMessage' : 'card.runPaused', { target });
}
