import type { TFunction } from 'i18next';
import { isSupportedChannelType } from '@/types/channel';
import type { CronJob } from '@/types/cron';

export function channelName(id: string, t: TFunction<'cron'>): string {
  return isSupportedChannelType(id) ? t(`channels:meta.${id}.name`) : id;
}

export function deliveryDestination(job: CronJob, t: TFunction<'cron'>): string {
  const delivery = job.delivery;
  if (delivery?.mode === 'managed' && job.target?.recipient) {
    return `${channelName(job.target.channelType, t)} · ${job.target.recipient}`;
  }
  if (delivery?.mode !== 'announce') return '';
  const channel = delivery.channel ? channelName(delivery.channel, t) : t('dialog.deliveryModeAnnounce');
  return delivery.to ? `${channel} · ${delivery.to}` : channel;
}

export function runConfirmation(job: CronJob, t: TFunction<'cron'>): string {
  const target = deliveryDestination(job, t);
  if (job.delivery?.mode === 'managed' || job.externalFailureAlert) {
    if (target) return t(job.enabled ? 'card.runWithExtraRoute' : 'card.runPausedWithExtraRoute', { target });
    return t(job.enabled ? 'card.runExternal' : 'card.runPausedExternal');
  }
  if (!target) return t(job.enabled ? 'card.runLocal' : 'card.runPausedLocal');
  return t(job.enabled ? 'card.runNowConfirmMessage' : 'card.runPaused', { target });
}
