import { useEffect, useState } from 'react';

// Keep the file in its workspace. Other windows only receive an invalidation.
function previewChannel(projectId: string, path: string) {
  if (typeof window.BroadcastChannel !== 'function') return;
  return new BroadcastChannel('oneprd:design:' + JSON.stringify([projectId, path]));
}

export function notifyPreview(projectId: string, path: string) {
  const channel = previewChannel(projectId, path);
  channel?.postMessage('saved');
  channel?.close();
}

export function useDesignRevision(projectId: string, path: string) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const channel = previewChannel(projectId, path);
    if (!channel) return;
    channel.onmessage = () => setRevision(value => value + 1);
    return () => channel.close();
  }, [projectId, path]);
  return revision;
}
