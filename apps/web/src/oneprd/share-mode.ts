// True when the preview page is running inside a shared link (standalone
// viewer bundle fed by embedded data): editing / agent actions are hidden there.
export function isSharePreview(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as { __ONEPRD_SHARE_PARAMS__?: Record<string, string> | undefined }).__ONEPRD_SHARE_PARAMS__ != null;
}
