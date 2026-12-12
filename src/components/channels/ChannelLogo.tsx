import { isSupportedChannelType, type ChannelType } from '@/types/channel';
import { cn } from '@/lib/utils';
import telegramIcon from '@/assets/channels/telegram.svg';
import discordIcon from '@/assets/channels/discord.svg';
import whatsappIcon from '@/assets/channels/whatsapp.svg';
import wechatIcon from '@/assets/channels/wechat.svg';
import dingtalkIcon from '@/assets/channels/dingtalk.svg';
import feishuIcon from '@/assets/channels/feishu.svg';
import wecomIcon from '@/assets/channels/wecom.svg';
import qqIcon from '@/assets/channels/qq.svg';
import telegramBrand from '@/assets/channels/brand/telegram.svg';
import discordBrand from '@/assets/channels/brand/discord.svg';
import whatsappBrand from '@/assets/channels/brand/whatsapp.svg';
import wechatBrand from '@/assets/channels/brand/wechat.png';
import dingtalkBrand from '@/assets/channels/brand/dingtalk.png';
import feishuBrand from '@/assets/channels/brand/feishu.png';
import wecomBrand from '@/assets/channels/brand/wecom.png';
import qqBrand from '@/assets/channels/brand/qq-logo.png';

const logos: Record<ChannelType, { mono: string; brand: string; brandClass?: string }> = {
  telegram: { mono: telegramIcon, brand: telegramBrand },
  discord: { mono: discordIcon, brand: discordBrand },
  whatsapp: { mono: whatsappIcon, brand: whatsappBrand },
  wechat: { mono: wechatIcon, brand: wechatBrand, brandClass: 'rounded-lg' },
  dingtalk: { mono: dingtalkIcon, brand: dingtalkBrand, brandClass: 'rounded-lg' },
  // Keep the white margin when the edge of the app icon is visible on dark surfaces.
  feishu: { mono: feishuIcon, brand: feishuBrand, brandClass: 'rounded-lg [object-view-box:inset(6%)] dark:[object-view-box:none]' },
  wecom: { mono: wecomIcon, brand: wecomBrand, brandClass: 'rounded-lg [object-view-box:inset(8%)] dark:[object-view-box:none]' },
  qqbot: { mono: qqIcon, brand: qqBrand },
};

interface ChannelLogoProps {
  type: string;
  variant?: 'mono' | 'brand';
  className?: string;
}

export function ChannelLogo({ type, variant = 'mono', className }: ChannelLogoProps) {
  if (isSupportedChannelType(type)) {
    const logo = logos[type];
    return (
      <img
        src={logo[variant]}
        alt=""
        aria-hidden="true"
        className={cn('h-5 w-5 shrink-0 object-contain', variant === 'mono' ? 'dark:invert' : logo.brandClass, className)}
      />
    );
  }
  return <span aria-hidden="true" title={type} className={cn('inline-flex h-5 w-5 shrink-0 items-center justify-center text-base', className)}>💬</span>;
}
