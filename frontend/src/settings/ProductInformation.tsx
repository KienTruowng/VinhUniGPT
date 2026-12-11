import { useTranslation } from 'react-i18next';

import VinhUniMark from '../assets/vinhuni-mark.svg?react';
import { Card } from '../components/ui/card';
import { SectionHeader } from '../components/ui/section-header';

export function AboutProduct() {
  const { t } = useTranslation();
  return (
    <Card padding="lg">
      <div className="flex flex-wrap items-center gap-4">
        <VinhUniMark aria-hidden className="text-primary size-12 shrink-0" />
        <div className="min-w-0 flex-1">
          <SectionHeader
            title={t('brand.name')}
            description={t('brand.about.version', { version: '2.0.0' })}
          />
        </div>
      </div>
      <p className="text-muted-foreground">{t('brand.about.description')}</p>
    </Card>
  );
}
