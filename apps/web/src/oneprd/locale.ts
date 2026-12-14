import type { Locale } from '../i18n';

// 原生 onePRD 的入口文案：宿主语言跟随宿主 locale，需求正文仍由模型用中文产出。
type Entry = { generate: string; extract: string; presets: string; generateHint: string };

const TEXT: Record<Locale, Entry> = {
  en: { generate: 'Generate PRD too', extract: 'Extract requirements', presets: 'ZTO cold-chain presets', generateHint: 'Ask for a PRD alongside this prototype' },
  id: { generate: 'Buat PRD juga', extract: 'Ekstrak kebutuhan', presets: 'Preset ZTO cold-chain', generateHint: 'Minta PRD bersama prototipe ini' },
  de: { generate: 'PRD mitgenerieren', extract: 'Anforderungen extrahieren', presets: 'ZTO-Cold-Chain-Presets', generateHint: 'PRD zusammen mit diesem Prototyp anfordern' },
  'zh-CN': { generate: '同时生成 PRD', extract: '仅提取需求', presets: '中通冷链预设', generateHint: '这次生成原型时一并产出 PRD' },
  'zh-TW': { generate: '同時產生 PRD', extract: '僅擷取需求', presets: '中通冷鏈預設', generateHint: '這次產生原型時一併產出 PRD' },
  'pt-BR': { generate: 'Gerar PRD também', extract: 'Extrair requisitos', presets: 'Presets ZTO cold-chain', generateHint: 'Pedir um PRD junto com este protótipo' },
  'es-ES': { generate: 'Generar PRD también', extract: 'Extraer requisitos', presets: 'Presets ZTO cold-chain', generateHint: 'Pedir un PRD junto con este prototipo' },
  ru: { generate: 'Сгенерировать PRD', extract: 'Извлечь требования', presets: 'Пресеты ZTO cold-chain', generateHint: 'Запросить PRD вместе с прототипом' },
  fa: { generate: 'تولید هم‌زمان PRD', extract: 'استخراج نیازمندی‌ها', presets: 'پریست‌های زنجیره سرد ZTO', generateHint: 'درخواست PRD همراه این نمونه' },
  ar: { generate: 'إنشاء PRD أيضاً', extract: 'استخراج المتطلبات', presets: 'إعدادات مسبقة لسلسلة التبريد', generateHint: 'اطلب PRD مع هذا النموذج' },
  ja: { generate: 'PRD も生成', extract: '要件のみ抽出', presets: 'ZTO コールドチェーンプリセット', generateHint: 'この試作と一緒に PRD を依頼' },
  ko: { generate: 'PRD도 생성', extract: '요구사항만 추출', presets: 'ZTO 콜드체인 프리셋', generateHint: '이 프로토타입과 함께 PRD 요청' },
  pl: { generate: 'Generuj też PRD', extract: 'Wyodrębnij wymagania', presets: 'Presety ZTO cold-chain', generateHint: 'Poproś o PRD razem z prototypem' },
  hu: { generate: 'PRD generálása is', extract: 'Követelmények kinyerése', presets: 'ZTO cold-chain presetek', generateHint: 'PRD kérése a prototípussal együtt' },
  fr: { generate: 'Générer aussi le PRD', extract: 'Extraire les exigences', presets: 'Préréglages ZTO cold-chain', generateHint: 'Demander un PRD avec ce prototype' },
  uk: { generate: 'Згенерувати PRD', extract: 'Витягти вимоги', presets: 'Пресети ZTO cold-chain', generateHint: 'Запросити PRD разом із прототипом' },
  tr: { generate: 'PRD de oluştur', extract: 'Gereksinimleri çıkar', presets: 'ZTO soğuk zincir ön ayarları', generateHint: 'Bu prototiple birlikte PRD iste' },
  th: { generate: 'สร้าง PRD ด้วย', extract: 'ดึงข้อกำหนดเท่านั้น', presets: 'พรีเซ็ต ZTO cold-chain', generateHint: 'ขอ PRD พร้อมต้นแบบนี้' },
  it: { generate: 'Genera anche il PRD', extract: 'Estrai requisiti', presets: 'Preset ZTO cold-chain', generateHint: 'Richiedi un PRD insieme al prototipo' },
};

export function onePrdText(locale: Locale): Entry {
  return TEXT[locale] ?? TEXT.en;
}
