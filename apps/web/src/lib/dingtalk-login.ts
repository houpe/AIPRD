import { isOpenDesignHostAvailable } from '@open-design/host';

/** 浏览器直连本机 daemon 时，登录完成应回到当前网页而不是唤起桌面端。 */
export function dingtalkStartBody(): { returnOrigin?: string } {
  if (isOpenDesignHostAvailable()) return {};
  if (typeof window === 'undefined' || window.location.protocol !== 'http:') return {};
  const { hostname, origin } = window.location;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return {};
  return { returnOrigin: origin };
}
