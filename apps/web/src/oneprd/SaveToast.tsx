import { Toast } from '../components/Toast';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import type { AutosaveNotice } from './useAutosave';

export function SaveToast({ notice, onDismiss }: { notice?: AutosaveNotice; onDismiss: () => void }) {
  const { locale } = useI18n();
  if (!notice) return null;
  const text = oneprdEditorText(locale);
  return <Toast
    key={notice.id}
    placement="top"
    portalToBody
    tone={notice.ok ? 'success' : 'error'}
    role={notice.ok ? 'status' : 'alert'}
    ttlMs={notice.ok ? 2200 : 5000}
    message={notice.ok ? text.autoSaved : text.autoSaveFailed}
    onDismiss={onDismiss}
  />;
}
