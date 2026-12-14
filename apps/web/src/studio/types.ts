// Studio keeps onePRD's short names; the shared contracts own the shapes.
import type {
  StudioBundle,
  StudioDesign,
  StudioDesignItem,
  StudioPresetId,
  StudioReviewInput,
  StudioSaveInput,
} from '@open-design/contracts/studio';

export type {
  StudioBundle as Bundle,
  StudioDesign as LocalDesign,
  StudioDesignItem as DesignItem,
  StudioPresetId as PresetId,
  StudioReviewInput as ReviewInput,
  StudioRevision as Revision,
  StudioRule as Rule,
  RuleStatus,
  StudioSaveInput as SaveInput,
} from '@open-design/contracts/studio';

export {
  STUDIO_PRESETS as PRESETS,
  finalizeStudioBundle as finalizeBundle,
  isStudioPreset as isPreset,
  parseStudioBundle as parseBundle,
  studioPresetPrompt as presetPrompt,
} from '@open-design/contracts/studio';

export type GenerateInput = {
  prompt: string;
  current: StudioBundle | null;
  preset?: StudioPresetId;
};

export type CanvasProps = {
  bundle: StudioBundle;
  disabled: boolean;
  onSave: (next: StudioBundle, summary: string, pending: boolean) => Promise<void>;
  onDirty: (dirty: boolean) => void;
  onSync: (prompt: string) => void;
};

export type StudioApi = {
  list(): Promise<StudioDesignItem[]>;
  load(id: string): Promise<StudioDesign>;
  save(input: StudioSaveInput): Promise<StudioDesign>;
  export(bundle: StudioBundle): Promise<string | null>;
  review(input: StudioReviewInput): Promise<string | null>;
  publish(input: StudioReviewInput, destination: string): Promise<string | null>;
  generate(input: GenerateInput): Promise<StudioBundle>;
  cancel(): Promise<void>;
};

export type StudioProps = {
  api: StudioApi;
  sample: StudioBundle;
  model: string | null;
  onSettings: () => void;
  onClassic: () => void;
};
