import {
  AudioLines,
  Bell,
  Brain,
  Globe,
  Info,
  Palette,
  Shield,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Card } from '../components/ui/card';
import { cn, focusRing } from '../lib/utils';
import { AppearanceSettings, ConversationDataSettings } from './General';
import CampusNotificationSettings from './CampusNotificationSettings';
import { AboutProduct } from './ProductInformation';
import TaskModelSection from './TaskModelSection';
import UniversityAISection from './UniversityAISection';
import VoiceSettings from './VoiceSettings';

const pages = {
  general: { icon: Palette, label: 'settings.general.sections.appearance' },
  language: { icon: Globe, label: 'settings.general.language' },
  ai: { icon: Brain, label: 'brand.settings.ai' },
  voice: { icon: AudioLines, label: 'brand.voice.title' },
  notifications: { icon: Bell, label: 'brand.settings.notifications' },
  data: { icon: Shield, label: 'brand.settings.data' },
  about: { icon: Info, label: 'brand.settings.about' },
} as const;

export type CampusSettingsPage = keyof typeof pages;
export const secondaryCampusPages = [
  'language',
  'ai',
  'voice',
  'notifications',
  'data',
  'about',
] as const;

export function isCampusSettingsPath(pathname: string) {
  const path = pathname.replace(/\/+$/, '');
  return (
    path === '/settings' ||
    Object.keys(pages).some((page) => path === `/settings/${page}`)
  );
}

export default function CampusSettings({ page }: { page: CampusSettingsPage }) {
  const { t } = useTranslation();
  const content = {
    general: <AppearanceSettings show="theme" />,
    language: <AppearanceSettings show="language" />,
    ai: (
      <>
        <UniversityAISection />
        <TaskModelSection />
      </>
    ),
    data: <ConversationDataSettings />,
    voice: <VoiceSettings />,
    notifications: <CampusNotificationSettings />,
    about: <AboutProduct />,
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-muted-foreground text-sm">
        {t('settings.general.subtitle')}
      </p>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)]">
        <Card variant="subtle" padding="sm">
          <nav
            aria-label={t('settings.label')}
            className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1"
          >
            {Object.entries(pages).map(([key, { icon: Icon, label }]) => (
              <Link
                key={key}
                to={`/settings/${key}`}
                aria-current={page === key ? 'page' : undefined}
                className={cn(
                  focusRing,
                  'hover:bg-accent flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm outline-none',
                  page === key && 'bg-primary/15 text-primary font-medium',
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {t(label)}
              </Link>
            ))}
          </nav>
        </Card>
        {page === 'about' || page === 'data' ? (
          <div className="min-w-0">{content[page]}</div>
        ) : (
          <Card padding="lg" className="min-w-0 gap-6">
            {content[page]}
          </Card>
        )}
      </div>
      {page !== 'about' ? <AboutProduct /> : null}
    </div>
  );
}
