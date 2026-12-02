'use client';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/core/i18n/hooks';

import { SettingsSection } from './settings-section';

export function NimiAccountSection() {
  const { locale } = useI18n();
  const zh = locale === 'zh-CN';
  return (
    <SettingsSection
      title={zh ? '已关联账号' : 'Linked accounts'}
      description={
        zh
          ? '将当前 DeerFlow 用户关联到 Nimi，以使用模型和网页工作区。'
          : 'Link your DeerFlow user to Nimi for model access and the web workspace.'
      }
    >
      <Button variant="outline" onClick={() => window.location.assign('/_nimi/account')}>
        {zh ? '管理 Nimi 关联与模型' : 'Manage Nimi account and models'}
      </Button>
    </SettingsSection>
  );
}
