import { Button } from '@open-design/components';
import type { ServiceUpdateStatus } from '@open-design/contracts';
import { isOpenDesignHostAvailable, type OpenDesignHostUpdaterStatusSnapshot } from '@open-design/host';
import { useEffect, useState } from 'react';
import type { Dict } from '../i18n/types';
import { useI18n } from '../i18n';
import {
  deriveUpdaterModel,
  isUpdaterDownloadFailure,
  readUpdaterStatus,
  requestOpenUpdateDialog,
  subscribeToUpdaterStatus,
} from '../lib/updater';
import { Icon } from './Icon';
import { ServiceUpdateControl } from './ServiceUpdateControl';
import styles from './HomeUpdateCheck.module.css';

const RELEASES_LATEST_URL = 'https://github.com/houpe/AIPRD/releases/latest';

type HomeStatusInfo = {
  key: keyof Dict;
  tone: 'neutral' | 'accent' | 'error';
  showVersion: boolean;
  vars?: Record<string, string | number>;
};

export function homeUpdateStatusInfo(status: OpenDesignHostUpdaterStatusSnapshot | null): HomeStatusInfo | null {
  if (status == null) return null;
  switch (status.state) {
    case 'checking':
      return { key: 'settings.updateStatusChecking', tone: 'neutral', showVersion: false };
    case 'downloading': {
      const percent = deriveUpdaterModel(status, { hostAvailable: true }).downloadProgress?.percent;
      return typeof percent === 'number'
        ? { key: 'settings.updateStatusDownloadingPercent', tone: 'neutral', showVersion: false, vars: { percent } }
        : { key: 'settings.updateStatusDownloading', tone: 'neutral', showVersion: false };
    }
    case 'available':
    case 'downloaded':
      return { key: 'updater.available', tone: 'accent', showVersion: true };
    case 'not-available':
      return { key: 'updater.upToDate', tone: 'neutral', showVersion: false };
    case 'error':
      return {
        key: isUpdaterDownloadFailure(status) ? 'updater.downloadFailedTitle' : 'updater.failed',
        tone: 'error',
        showVersion: false,
      };
    case 'unsupported':
      return { key: 'updater.manualDownload', tone: 'neutral', showVersion: false };
    default:
      return null;
  }
}

/**
 * 主页常驻的「检查更新」入口：点击立即打开更新弹窗并触发手动检查，
 * 不必去菜单栏或设置里找，也不用等后台 6 小时轮询。按钮旁同步显示状态摘要。
 */
export function HomeUpdateCheck() {
  const { t } = useI18n();
  const hostAvailable = isOpenDesignHostAvailable();
  const [status, setStatus] = useState<OpenDesignHostUpdaterStatusSnapshot | null>(null);
  const [serviceStatus, setServiceStatus] = useState<ServiceUpdateStatus | null>(null);

  useEffect(() => {
    if (hostAvailable) return undefined;
    let cancelled = false;
    void fetch('/api/service-update/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: ServiceUpdateStatus | null) => {
        if (!cancelled && body?.supported === true) setServiceStatus(body);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [hostAvailable]);

  useEffect(() => {
    if (!hostAvailable) return undefined;
    let mounted = true;
    void readUpdaterStatus({ payload: { source: 'home-check-update:mount' } }).then((result) => {
      if (mounted && result.ok) setStatus(result.status);
    });
    const unsubscribe = subscribeToUpdaterStatus((next) => {
      if (mounted) setStatus(next);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [hostAvailable]);

  if (!hostAvailable) {
    if (serviceStatus?.supported) {
      return <ServiceUpdateControl initialStatus={serviceStatus} />;
    }
    return (
      <a
        className={styles.trigger}
        data-testid="home-check-update-link"
        href={RELEASES_LATEST_URL}
        rel="noopener noreferrer"
        target="_blank"
        title={t('updater.manualDownload')}
      >
        <Icon name="refresh" size={12} />
        <span>{t('settings.updateCheck')}</span>
      </a>
    );
  }

  const model = deriveUpdaterModel(status, { hostAvailable: true });
  const info = homeUpdateStatusInfo(status);
  const highlight = status?.state === 'available' || status?.state === 'downloaded' || status?.state === 'downloading';
  const versionSuffix = info?.showVersion && model.availableVersion ? ` v${model.availableVersion}` : '';

  return (
    <span className={styles.wrap} data-testid="home-update-check">
      <Button
        aria-label={t('settings.updateCheck')}
        className={styles.button}
        data-testid="home-check-update-button"
        disabled={status?.state === 'checking'}
        size="sm"
        type="button"
        variant={highlight ? 'primary-ghost' : 'secondary'}
        onClick={() => requestOpenUpdateDialog('home-check-update')}
      >
        <Icon name="refresh" size={12} />
        <span>{t('settings.updateCheck')}</span>
      </Button>
      {info ? (
        <span
          aria-live="polite"
          className={`${styles.status} ${info.tone === 'accent' ? styles.statusAccent : info.tone === 'error' ? styles.statusError : ''}`}
          data-testid="home-update-status"
        >
          {t(info.key, info.vars)}{versionSuffix}
        </span>
      ) : null}
    </span>
  );
}
