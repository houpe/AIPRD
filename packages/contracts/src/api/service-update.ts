/**
 * Browser-service self-update contract (local daemon resident service + browser UI).
 *
 * Used by the pure Node service deployment (no Electron host bridge) where the
 * daemon both serves the web UI and owns downloading, verifying, and activating
 * new service versions under `<serviceHome>/versions/<version>` via symlink swap.
 * Desktop Electron builds keep using the host updater (`window.openDesignHost`)
 * and are unaffected by these endpoints (`supported: false` outside service mode).
 */

export const DEFAULT_SERVICE_UPDATE_METADATA_URL =
  'https://github.com/houpe/AIPRD/releases/download/e2e/service-metadata.json';

export const SERVICE_UPDATE_RELEASE_TAG = 'e2e';

export type ServiceUpdatePhase =
  | 'idle'
  | 'checking'
  | 'not-available'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'applying'
  | 'error';

export interface ServiceUpdateArtifact {
  name: string;
  url: string;
  sha256: string;
  size?: number;
}

export interface ServiceUpdateFeedMetadata {
  version: 1;
  releaseVersion: string;
  channel?: string;
  publishedAt?: string;
  service: ServiceUpdateArtifact;
}

export interface ServiceUpdateStatus {
  /** False when the daemon is not running as the managed local browser service. */
  supported: boolean;
  state: ServiceUpdatePhase;
  currentVersion: string;
  availableVersion: string | null;
  downloadedVersion: string | null;
  /** 0-100 during download, null when not downloading. */
  progressPercent: number | null;
  /** True when a previous version directory exists and `previous` symlink is valid. */
  canRollback: boolean;
  error: string | null;
}
