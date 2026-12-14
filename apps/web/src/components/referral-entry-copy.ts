export const referralEntryCopy: Record<string, readonly [string, string]> = {
  'zh-CN': ['邀请好友获重置卡', '首订后，双方各得 1 张'],
  'zh-TW': ['邀請好友獲得重設卡', '首次訂閱後，雙方各得 1 張'],
  id: ['Bagikan oneDesign', 'Dapatkan kartu reset'],
  fa: ['oneDesign را به اشتراک بگذارید', 'کارت بازنشانی بگیرید'],
  ar: ['شارك oneDesign', 'احصل على بطاقات إعادة الضبط'],
  pl: ['Udostępnij oneDesign', 'Zdobądź karty resetowania'],
  hu: ['Oszd meg az OpenDesignt', 'Szerezz visszaállító kártyákat'],
  uk: ['Поділіться oneDesign', 'Отримуйте картки скидання'],
  tr: ['oneDesign’ı paylaş', 'Sıfırlama kartları kazan'],
  th: ['แชร์ oneDesign', 'รับการ์ดรีเซ็ต'],
  it: ['Condividi oneDesign', 'Ottieni carte di ripristino'],
  en: ['Share oneDesign', 'Earn reset cards'],
  pt: ['Partilhe oneDesign', 'Ganhe cartões reset'],
  es: ['Comparte oneDesign', 'Gana tarjetas reset'],
  ru: ['Делись oneDesign', 'Получи карту сброса'],
  fr: ['Partager oneDesign', 'Cartes reset offertes'],
  ko: ['oneDesign 공유', '초대로 초기화 카드'],
  de: ['oneDesign teilen', 'Reset-Karten erhalten'],
  ja: ['友達を招待して特典獲得', '利用枠リセット特典をプレゼント'],
};
export function getReferralEntryCopy(locale: string): readonly [string, string] {
  return referralEntryCopy[locale] ?? referralEntryCopy[locale.split('-')[0] ?? ''] ?? ['Share oneDesign', 'Earn reset cards'];
}
