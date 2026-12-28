import { Button } from '@open-design/components';
import type { ServiceUpdateStatus } from '@open-design/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dict } from '../i18n/types';
import { useI18n } from '../i18n';
import { Icon } from './Icon';
import homeStyles from './HomeUpdateCheck.module.css';
import styles from './ServiceUpdateControl.module.css';

type BadgeInfo = {
  key: keyof Dict;
  tone: 'neutral' | 'accent' | 'error';
  vars?: Record<string, string | number>;
  versionSuffix?: boolean;
};

function serviceBadgeInfo(status: ServiceUpdateStatus | null): BadgeInfo | null {
  if (status == null) return null;
  switch (status.state) {
    case 'checking':
      return { key: 'settings.updateStatusChecking', tone: 'neutral' };
    case 'downloading':
      return typeof status.progressPercent === 'number'
        ? { key: 'settings.updateStatusDownloadingPercent', tone: 'neutral', vars: { percent: status.progressPercent } }
        : { key: 'updater.downloading', tone: 'neutral' };
    case 'available':
    case 'downloaded':
      return { key: 'updater.available', tone: 'accent', versionSuffix: true };
    case 'not-available':
      return { key: 'updater.upToDate', tone: 'neutral' };
    case 'error':
      return { key: 'updater.failed', tone: 'error' };
    default:
      return null;
  }
}

export function ServiceUpdateControl({
  initialStatus = null,
  onReload,
}: {
  initialStatus?: ServiceUpdateStatus | null;
  onReload?: () => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<ServiceUpdateStatus | null>(initialStatus);
  const [open, setOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartTimedOut, setRestartTimedOut] = useState(false);
  const [posting, setPosting] = useState(false);

  const reloadRef = useRef(onReload ?? (() => window.location.reload()));
  reloadRef.current = onReload ?? (() => window.location.reload());

  const statusTimerRef = useRef<number | null>(null);
  const restartIntervalRef = useRef<number | null>(null);
  const restartTimeoutRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (statusTimerRef.current != null) {
      window.clearInterval(statusTimerRef.current);
      statusTimerRef.current = null;
    }
    if (restartIntervalRef.current != null) {
      window.clearInterval(restartIntervalRef.current);
      restartIntervalRef.current = null;
    }
    if (restartTimeoutRef.current != null) {
      window.clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (initialStatus != null) return;
    let cancelled = false;
    void fetch('/api/service-update/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: ServiceUpdateStatus | null) => {
        if (!cancelled && body != null) setStatus(body);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [initialStatus]);

  const refreshStatus = useCallback(async (): Promise<ServiceUpdateStatus | null> => {
    try {
      const response = await fetch('/api/service-update/status', { cache: 'no-store' });
      if (!response.ok) return null;
      const next = (await response.json()) as ServiceUpdateStatus;
      setStatus(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const startRestartWatch = useCallback((expectedVersion: string | null, previousVersion: string | null) => {
    if (restartIntervalRef.current != null) window.clearInterval(restartIntervalRef.current);
    if (restartTimeoutRef.current != null) window.clearTimeout(restartTimeoutRef.current);
    setRestarting(true);
    setRestartTimedOut(false);
    setOpen(true);
    let wrongVersionHits = 0;
    restartIntervalRef.current = window.setInterval(() => {
      void fetch('/api/health', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { ok?: boolean; version?: string } | null) => {
          if (body?.ok !== true) return;
          const matches = expectedVersion != null
            ? body.version === expectedVersion
            : body.version != null && body.version !== previousVersion;
          if (matches) {
            clearTimers();
            reloadRef.current();
            return;
          }
          // Service came back on an unexpected version (e.g. supervisor auto-rolled back).
          wrongVersionHits += 1;
          if (wrongVersionHits >= 4) {
            if (restartIntervalRef.current != null) {
              window.clearInterval(restartIntervalRef.current);
              restartIntervalRef.current = null;
            }
            setRestarting(false);
            void refreshStatus();
          }
        })
        .catch(() => {
          // Expected while daemon restarts.
        });
    }, 1500);
    restartTimeoutRef.current = window.setTimeout(() => {
      if (restartIntervalRef.current != null) {
        window.clearInterval(restartIntervalRef.current);
        restartIntervalRef.current = null;
      }
      setRestartTimedOut(true);
    }, 120_000);
  }, [clearTimers, refreshStatus]);

  const runAction = useCallback(async (action: 'check' | 'download' | 'apply' | 'rollback') => {
    if (restarting) return;
    setPosting(true);
    try {
      const response = await fetch(`/api/service-update/${action}`, { method: 'POST' });
      const next = (await response.json()) as ServiceUpdateStatus;
      setStatus(next);
      if (action === 'apply' && next.state === 'applying') {
        startRestartWatch(next.availableVersion, next.currentVersion);
      } else if (action === 'rollback' && next.state === 'applying') {
        startRestartWatch(null, next.currentVersion);
      }
    } catch {
      await refreshStatus();
    } finally {
      setPosting(false);
    }
  }, [refreshStatus, restarting, startRestartWatch]);

  // Poll status while background check or download is active.
  useEffect(() => {
    if (statusTimerRef.current != null) {
      window.clearInterval(statusTimerRef.current);
      statusTimerRef.current = null;
    }
    if (restarting) return;
    const state = status?.state;
    if (state === 'checking' || state === 'downloading') {
      statusTimerRef.current = window.setInterval(() => { void refreshStatus(); }, 800);
    }
    return () => {
      if (statusTimerRef.current != null) {
        window.clearInterval(statusTimerRef.current);
        statusTimerRef.current = null;
      }
    };
  }, [status?.state, restarting, refreshStatus]);

  const handleOpen = () => {
    setOpen(true);
    const state = status?.state ?? 'idle';
    if (!restarting && state !== 'checking' && state !== 'downloading' && state !== 'available' && state !== 'downloaded') {
      void runAction('check');
    } else if (state === 'available') {
      // Already knows about a version; keep it visible.
    }
  };

  const renderBody = () => {
    if (restartTimedOut) {
      return <p className={styles.body}>{t('serviceUpdate.restartTimeout')}</p>;
    }
    if (restarting || status?.state === 'applying') {
      return <p className={styles.body}>{t('serviceUpdate.restarting')}</p>;
    }
    switch (status?.state) {
      case 'checking':
      case 'idle':
        return <p className={styles.body}>{t('settings.updateStatusChecking')}</p>;
      case 'downloading':
        return (
          <>
            <p className={styles.body}>
              {typeof status.progressPercent === 'number'
                ? t('settings.updateStatusDownloadingPercent', { percent: status.progressPercent })
                : t('updater.downloading')}
            </p>
            <div className={styles.progressBar}>
              <div className={styles.progressFill} style={{ width: `${status.progressPercent ?? 0}%` }} />
            </div>
          </>
        );
      case 'available':
        return (
          <>
            <p className={styles.body}>
              {status.availableVersion ? t('updater.dialogAvailableVersion', { version: status.availableVersion }) : t('updater.available')}
            </p>
          </>
        );
      case 'downloaded':
        return (
          <p className={styles.body}>
            {t('serviceUpdate.readyBody', { version: status.downloadedVersion ?? status.availableVersion ?? '' })}
          </p>
        );
      case 'not-available':
        return <p className={styles.body}>{t('updater.upToDate')}</p>;
      case 'error':
        return (
          <p className={`${styles.body} ${styles.errorText}`} role="alert">
            {t('serviceUpdate.checkFailed', { reason: status.error ?? '' })}
          </p>
        );
      default:
        return null;
    }
  };

  const info = serviceBadgeInfo(status);
  const highlight = status?.state === 'available' || status?.state === 'downloaded' || status?.state === 'downloading';
  const versionSuffix = info?.versionSuffix && status?.availableVersion ? ` v${status.availableVersion}` : '';

  const renderActions = () => {
    if (restartTimedOut) {
      return (
        <Button variant="primary" type="button" onClick={() => reloadRef.current()} data-testid="service-update-reload">
          {t('serviceUpdate.manualRefresh')}
        </Button>
      );
    }
    if (restarting || status?.state === 'applying') return null;
    switch (status?.state) {
      case 'available':
        return (
          <Button variant="primary" type="button" disabled={posting} onClick={() => void runAction('download')} data-testid="service-update-download">
            {t('serviceUpdate.download')}
          </Button>
        );
      case 'downloaded':
        return (
          <Button variant="primary" type="button" disabled={posting} onClick={() => void runAction('apply')} data-testid="service-update-apply">
            {t('serviceUpdate.apply')}
          </Button>
        );
      case 'error':
        return (
          <Button variant="primary" type="button" disabled={posting} onClick={() => void runAction('check')} data-testid="service-update-retry">
            {t('serviceUpdate.retry')}
          </Button>
        );
      default:
        return (
          <>
            {status?.canRollback ? (
              <Button variant="secondary" type="button" disabled={posting || restarting} onClick={() => void runAction('rollback')}>
                {t('serviceUpdate.rollback')}
              </Button>
            ) : null}
            <Button variant="secondary" type="button" disabled={posting || status?.state === 'checking'} onClick={() => void runAction('check')}>
              {t('settings.updateCheck')}
            </Button>
          </>
        );
    }
  };

  return (
    <>
      <span className={homeStyles.wrap} data-testid="home-service-update">
        <Button
          aria-label={t('settings.updateCheck')}
          className={homeStyles.button}
          data-testid="home-service-update-button"
          size="sm"
          type="button"
          variant={highlight ? 'primary-ghost' : 'secondary'}
          onClick={handleOpen}
        >
          <Icon name="refresh" size={12} />
          <span>{t('settings.updateCheck')}</span>
        </Button>
        {info ? (
          <span
            aria-live="polite"
            className={`${homeStyles.status} ${info.tone === 'accent' ? homeStyles.statusAccent : info.tone === 'error' ? homeStyles.statusError : ''}`}
            data-testid="home-service-update-status"
          >
            {t(info.key, info.vars)}{versionSuffix}
          </span>
        ) : null}
      </span>

      <div
        className={`${styles.overlay} ${open ? styles.overlayOpen : ''}`}
        aria-hidden={!open}
        data-testid="service-update-overlay"
        onClick={(event) => {
          if (event.target === event.currentTarget && !restarting) setOpen(false);
        }}
      >
        <section
          aria-labelledby="service-update-dialog-title"
          aria-modal="true"
          className={styles.card}
          data-testid="service-update-dialog"
          role="dialog"
        >
          <div className={styles.header}>
            <h2 className={styles.title} id="service-update-dialog-title">{t('serviceUpdate.title')}</h2>
            <button aria-label={t('common.close')} className={styles.close} type="button" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          {status?.currentVersion ? (
            <p className={styles.meta}>{t('serviceUpdate.currentVersion', { version: status.currentVersion })}</p>
          ) : null}
          {renderBody()}
          <div className={styles.actions}>
            {!restarting && !restartTimedOut ? (
              <button className={homeStyles.trigger} type="button" onClick={() => setOpen(false)}>
                {t('updater.later')}
              </button>
            ) : null}
            {renderActions()}
          </div>
        </section>
      </div>
    </>
  );
}
