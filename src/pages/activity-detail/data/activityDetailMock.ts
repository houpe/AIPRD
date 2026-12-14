export type RouteWaypoint = {
  id: string;
  label: string;
  time: string;
  title: string;
  description: string;
  note: string;
  x: number;
  y: number;
};

export function getRouteDiagram(waypoints: RouteWaypoint[]) {
  const middle = Math.floor(waypoints.length / 2);
  return {
    overview: waypoints.filter((_, index) => index === 0 || index === middle || index === waypoints.length - 1),
    path: waypoints.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' '),
  };
}

export type ActivityStatus = 'open' | 'route-updating' | 'formation-pending' | 'registration-closed' | 'cancelled' | 'ended';
export type ActivityVisibility = 'public' | 'private' | 'under-review';

export type DetailViewer = {
  signedIn: boolean;
  isOrganizer: boolean;
  canViewRestrictedActivity: boolean;
  profileName?: string;
};

export type DetailActivity = {
  id: string;
  title: string;
  type: string;
  destination: string;
  timeLabel: string;
  registrationDeadline: string;
  visibility: ActivityVisibility;
  status: ActivityStatus;
  cancellationReason?: string;
  cover: string;
  gallery: string[];
  galleryLabels?: string[];
  galleryCaption?: string;
  route: {
    distance: string;
    duration: string;
    elevation: string;
    difficulty: string;
    terrain: string;
    summary: string;
    accessibilitySummary: string;
    waypoints: RouteWaypoint[];
  };
  recruitment: {
    capacity: number;
    joined: number;
    fee: string;
    feeNote: string;
    included: string[];
    excluded: string[];
    requirements: string;
    waitlistEnabled: boolean;
  };
  organizer: {
    name: string;
    identity: string;
    avatar: string;
    introduction: string;
  };
  highlights: string[];
  preparation: {
    meeting: string;
    transport: string;
    weather: string;
    requiredGear: string[];
    suggestedGear: string[];
    risks: string[];
    safetyPlan: string;
    formationNotice: string;
  };
};

export const cloudValleyActivity: DetailActivity = {
  id: 'activity-1',
  title: '云谷溪线轻徒步',
  type: '周末轻徒步',
  destination: '西山环线 · 青岚地铁 A 口集合',
  timeLabel: '9 月 13 日 周六 · 08:30 — 15:30',
  registrationDeadline: '9 月 12 日 18:00 截止报名',
  visibility: 'public',
  status: 'open',
  cover: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1600&q=88',
  gallery: [
    'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1600&q=88',
    'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=900&q=84',
    'https://images.unsplash.com/photo-1445308394109-4ec2920981b1?auto=format&fit=crop&w=900&q=84',
  ],
  galleryLabels: ['树荫多 · 溪谷缓行'],
  galleryCaption: '适合把周末留给山野',
  route: {
    distance: '6.8 km',
    duration: '约 2.5 小时',
    elevation: '累计爬升 320 m',
    difficulty: '休闲 · 新手友好',
    terrain: '林荫山径 / 溪谷碎石路',
    summary: '从青岚地铁 A 口集合，沿云谷溪谷缓行，经枫林补水点和观景台，至北麓停车场结束。',
    accessibilitySummary: '路线从青岚地铁 A 口集合，徒步经云谷入口、枫林补水点和云台观景点，至北麓停车场结束；全程约 6.8 公里、2.5 小时、累计爬升 320 米。',
    waypoints: [
      { id: 'meet', label: '集合', time: '08:30', title: '青岚地铁 A 口集合', description: '领队核对报名信息、完成热身与装备检查。', note: '请在 08:20 前到达，不等待迟到人员。', x: 13, y: 76 },
      { id: 'start', label: '起点', time: '09:00', title: '云谷入口起步', description: '从林荫石阶进入溪谷，前 1 公里缓慢爬升。', note: '石阶潮湿时请放慢步速。', x: 34, y: 58 },
      { id: 'rest', label: '补水', time: '10:20', title: '枫林补水点', description: '短暂补水休息，卫生间位于补给亭旁。', note: '停留约 15 分钟，请携带个人垃圾。', x: 56, y: 36 },
      { id: 'view', label: '观景', time: '11:15', title: '云台观景点', description: '抵达半程开阔平台，集体拍照后原路转向北麓。', note: '崖边区域需遵循领队提示。', x: 76, y: 26 },
      { id: 'end', label: '终点', time: '12:30', title: '北麓停车场结束', description: '清点人员，按小组自行返程或搭乘公交。', note: '无统一返程车，请提前安排交通。', x: 89, y: 64 },
    ],
  },
  recruitment: {
    capacity: 18,
    joined: 12,
    fee: '¥88 / 人',
    feeNote: '费用仅用于本次活动组织与公共物资；本页不提供站内支付。',
    included: ['活动组织与领队带队', '基础应急物资', '公共补给与垃圾袋'],
    excluded: ['往返交通', '个人餐食与饮水', '个人保险与装备租赁'],
    requirements: '建议有每周一次步行或运动习惯；可独立完成 6—7 公里轻徒步。未满 18 岁需由监护人同行。',
    waitlistEnabled: true,
  },
  organizer: {
    name: '林野',
    identity: '认证领队',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=180&q=84',
    introduction: '带队 3 年，偏爱把城市周边的溪谷和林线走成轻松、可抵达的周末。',
  },
  highlights: ['树荫覆盖多', '溪谷缓行', '新手可走', '小团同行'],
  preparation: {
    meeting: '青岚地铁 A 口右侧广场，08:20 签到，08:30 准时出发。',
    transport: '建议乘地铁至青岚站；自驾请停北麓停车场，再步行 8 分钟至集合点。',
    weather: '天气以出发前提醒为准；如有雷暴或暴雨预警，领队会更新活动安排。',
    requiredGear: ['防滑徒步鞋', '至少 1 L 饮水', '防晒或雨具'],
    suggestedGear: ['登山杖', '能量补给', '薄外套'],
    risks: ['雨后石阶湿滑', '溪谷信号较弱', '观景台边缘需保持距离'],
    safetyPlan: '领队与收尾协作各 1 名，携带基础应急药包；全程按队伍节奏行进，不单独离队。',
    formationNotice: '报名截止后将结合天气与路线状况确认成行；收费以活动说明为准。',
  },
};

export const defaultDetailViewer: DetailViewer = {
  signedIn: true,
  isOrganizer: false,
  canViewRestrictedActivity: false,
  profileName: '林小满',
};

export function findActivityDetail(activityId?: string | null) {
  if (activityId == null || activityId === cloudValleyActivity.id) return cloudValleyActivity;
  return undefined;
}

export function getActivityDetail(activityId?: string | null) {
  return findActivityDetail(activityId) ?? cloudValleyActivity;
}
