// Studio entry mounted from App.tsx dispatch. Studio is a Chinese-only surface
// and keeps its own dark shell, so it only needs the current model label and a
// way to open settings / leave for the classic home.
import { useMemo } from 'react';
import type { AppConfig } from '../types';
import { createStudioApi } from './api';
import { sample } from './sample';
import { Studio } from './Studio';

export function StudioView({
  config,
  onSettings,
  onClassic,
}: {
  config: AppConfig;
  onSettings: () => void;
  onClassic: () => void;
}) {
  const model = config.agentModels?.[config.agentId ?? '']?.model ?? null;
  const api = useMemo(
    () =>
      createStudioApi({
        agentId: () => config.agentId,
        model: () => model,
      }),
    [config.agentId, model],
  );
  return <Studio api={api} sample={sample} model={model} onSettings={onSettings} onClassic={onClassic} />;
}
