import { MessageSquareShare } from 'lucide-react';
import { toUiChannelType } from '@/lib/channel-alias';
import { isSupportedChannelType, type ChannelType } from '@/types/channel';
import { cn } from '@/lib/utils';
import telegramBrand from '@/assets/channels/brand/telegram.svg';
import discordBrand from '@/assets/channels/brand/discord.svg';
import whatsappBrand from '@/assets/channels/brand/whatsapp.svg';
import wechatBrand from '@/assets/channels/brand/wechat.png';
import dingtalkBrand from '@/assets/channels/brand/dingtalk.png';
import feishuBrand from '@/assets/channels/brand/feishu.png';
import wecomBrand from '@/assets/channels/brand/wecom.png';
import qqBrand from '@/assets/channels/brand/qq-logo.png';

const logos: Record<ChannelType, { src: string; className?: string }> = {
  telegram: { src: telegramBrand },
  discord: { src: discordBrand },
  whatsapp: { src: whatsappBrand },
  // Scale the app artwork's corners with the logo, including in 14px sidebar chips.
  wechat: { src: wechatBrand, className: 'rounded-[25%]' },
  dingtalk: { src: dingtalkBrand, className: 'rounded-[25%]' },
  // Keep the white margin when the edge of the app icon is visible on dark surfaces.
  feishu: { src: feishuBrand, className: 'rounded-[25%] [object-view-box:inset(6%)] dark:[object-view-box:none]' },
  wecom: { src: wecomBrand, className: 'rounded-[25%] [object-view-box:inset(8%)] dark:[object-view-box:none]' },
  qqbot: { src: qqBrand },
};

interface ChannelLogoProps {
  type: string;
  className?: string;
}

export function ChannelLogo({ type, className }: ChannelLogoProps) {
  const channel = toUiChannelType(type);
  const size = cn('h-5 w-5 shrink-0', className);
  if (!isSupportedChannelType(channel)) {
    return <MessageSquareShare aria-hidden="true" className={size} />;
  }
  const logo = logos[channel];
  return <img src={logo.src} alt="" aria-hidden="true" className={cn('object-contain', logo.className, size)} />;
}
