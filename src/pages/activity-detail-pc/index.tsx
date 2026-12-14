/**
 * @name 【示例】活动详情页（电脑端）
 */
import { FormEvent, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, ChevronUp,
  CircleAlert, Clock3, Compass, Copy, Footprints, MapPin, Mountain, Route,
  Share2, ShieldCheck, Sparkles, UsersRound, X,
} from 'lucide-react';
import { cloudValleyActivity, defaultDetailViewer, findActivityDetail, getRouteDiagram } from './data/activityDetailMock';
import { RequirementMarker } from './components/RequirementMarker';
import { protolinkRequirementAnnotations } from './protolink.requirements';
import '../../styles/app.css';
import './style.css';

type ModalKind = 'signup' | 'route' | 'success' | 'notice' | null;
type ShareFeedback = 'success' | 'failure' | null;
type ActionKind = 'signup' | 'waitlist' | 'registered' | 'waitlisted' | 'login' | 'notice' | 'disabled';

type SignupForm = {
  name: string;
  emergencyName: string;
  emergencyPhone: string;
  safetyAccepted: boolean;
};

// The sidebar opens this example without an activity. A card link supplies its own ID.
const activityId = new URLSearchParams(window.location.search).get('activityId') ?? cloudValleyActivity.id;
const requestedActivity = findActivityDetail(activityId);
const activity = requestedActivity ?? cloudValleyActivity;
const viewer = defaultDetailViewer;
const routeDiagram = getRouteDiagram(activity.route.waypoints);
const namePattern = /^[A-Za-z\u4E00-\u9FFF\u00B7 ]{2,20}$/;

function RouteDiagram({ selectedId, onSelect, compact = false }: {
  selectedId: string;
  onSelect: (id: string) => void;
  compact?: boolean;
}) {
  const visibleWaypoints = compact ? routeDiagram.overview : activity.route.waypoints;
  return (
    <div className={`detail-route-diagram ${compact ? 'is-compact' : ''}`} aria-label={activity.route.accessibilitySummary}>
      <div className="detail-contour contour-one" />
      <div className="detail-contour contour-two" />
      <div className="detail-contour contour-three" />
      <svg className="detail-route-line" viewBox="0 0 100 100" role="img" aria-label={`${activity.title}路线示意`}>
        <path d={routeDiagram.path} fill="none" pathLength="1" />
      </svg>
      {visibleWaypoints.map((waypoint) => (
        <button className={`detail-map-point ${selectedId === waypoint.id ? 'is-active' : ''}`} key={waypoint.id} onClick={(event) => { event.stopPropagation(); onSelect(waypoint.id); }} style={{ left: `${waypoint.x}%`, top: `${waypoint.y}%` }} type="button">
          <span aria-hidden="true" /><b>{waypoint.label}</b>
        </button>
      ))}
      <div className="detail-map-caption"><Route size={15} /> 受控路线示意 · 非导航地图</div>
    </div>
  );
}

function DetailUnavailable({ restricted = false }: { restricted?: boolean }) {
  return (
    <main className="activity-detail-pc detail-unavailable-page">
      <section className="detail-unavailable-card" aria-labelledby="detail-unavailable-title">
        <CircleAlert size={28} />
        <p>{restricted ? '访问受限' : '未找到活动'}</p>
        <h1 id="detail-unavailable-title">{restricted ? '该活动暂不可访问' : '活动不存在或已不可访问'}</h1>
        <span>{restricted ? '非公开或审核中的活动仅对发起人及已授权访问者开放。' : '请返回活动列表，查看仍可访问的活动。'}</span>
        <a className="detail-unavailable-link" href="../activity-list-pc/"><ArrowLeft size={17} /> 返回活动列表</a>
      </section>
    </main>
  );
}

function DetailPcPage() {
  const [selectedWaypoint, setSelectedWaypoint] = useState(activity.route.waypoints[0]?.id ?? '');
  const [modal, setModal] = useState<ModalKind>(null);
  const [isRegistered, setIsRegistered] = useState(false);
  const [isWaitlisted, setIsWaitlisted] = useState(false);
  const [isFeeOpen, setIsFeeOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [shareFeedback, setShareFeedback] = useState<ShareFeedback>(null);
  const [actionNotice, setActionNotice] = useState('');
  const [form, setForm] = useState<SignupForm>({ name: viewer.profileName ?? '', emergencyName: '', emergencyPhone: '', safetyAccepted: false });
  const [formErrors, setFormErrors] = useState<Partial<Record<keyof SignupForm, string>>>({});

  if (!requestedActivity) return <DetailUnavailable />;
  const canView = activity.visibility === 'public' || viewer.isOrganizer || viewer.canViewRestrictedActivity;
  if (!canView) return <DetailUnavailable restricted />;

  const joined = activity.recruitment.joined + (isRegistered ? 1 : 0);
  const remaining = Math.max(0, activity.recruitment.capacity - joined);
  const isFull = remaining === 0;
  const selected = activity.route.waypoints.find((waypoint) => waypoint.id === selectedWaypoint) ?? activity.route.waypoints[0];

  const action: { kind: ActionKind; status: string; summary: string; label: string } = (() => {
    if (activity.status === 'cancelled') return { kind: 'notice', status: '活动已取消', summary: activity.cancellationReason ?? '活动已取消，报名入口已关闭。', label: '查看活动记录' };
    if (activity.status === 'ended') return { kind: 'notice', status: '活动已结束', summary: '活动已结束，历史内容仍可查看。', label: '查看活动记录' };
    if (activity.status === 'route-updating') return { kind: 'disabled', status: '路线信息更新中', summary: '路线信息更新中，暂停新报名。', label: '报名暂停' };
    if (viewer.isOrganizer) return { kind: 'notice', status: '发起人视角', summary: '你正在查看自己发起的活动。', label: '管理活动' };
    if (isRegistered) return { kind: 'registered', status: '已报名', summary: '报名已确认，已占用一个确认名额。', label: '查看报名信息' };
    if (isWaitlisted) return { kind: 'waitlisted', status: '已加入候补', summary: '你尚未占用确认名额。', label: '查看候补信息' };
    if (activity.status === 'formation-pending') return { kind: 'notice', status: '待成行确认', summary: '正在等待发起人确认活动安排，暂停普通报名。', label: '查看活动安排' };
    if (activity.status === 'registration-closed') return { kind: 'disabled', status: '报名已截止', summary: '报名已截止，活动内容仍可浏览。', label: '报名已截止' };
    if (isFull && activity.recruitment.waitlistEnabled) return { kind: 'waitlist', status: '名额已满', summary: '活动已满员，可申请加入候补。', label: '加入候补' };
    if (isFull) return { kind: 'disabled', status: '名额已满', summary: '活动已满员，未开启候补。', label: '报名已满' };
    if (!viewer.signedIn) return { kind: 'login', status: '登录后可报名', summary: `还剩 ${remaining} 个名额，登录后返回此活动即可报名。`, label: '登录后报名' };
    return { kind: 'signup', status: '可报名', summary: `还剩 ${remaining} 个名额`, label: '立即报名' };
  })();

  const handleShare = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(window.location.href);
      setShareFeedback('success');
      window.setTimeout(() => setShareFeedback(null), 3000);
    } catch {
      setShareFeedback('failure');
    }
  };

  const openAction = () => {
    if (action.kind === 'signup') setModal('signup');
    if (action.kind === 'waitlist') { setIsWaitlisted(true); setModal('success'); }
    if (action.kind === 'registered' || action.kind === 'waitlisted') setModal('success');
    if (action.kind === 'login') { setActionNotice('请先登录；登录成功后应返回当前活动与原滚动位置。'); setModal('notice'); }
    if (action.kind === 'notice') {
      setActionNotice(
        action.label === '管理活动'
          ? '活动管理入口将在独立的活动管理页提供。'
          : action.status === '待成行确认'
            ? '活动正在等待发起人确认成行安排，请留意本页后续更新。'
            : '此活动的历史内容可继续在当前页面浏览。',
      );
      setModal('notice');
    }
  };

  const submitSignup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: Partial<Record<keyof SignupForm, string>> = {};
    if (!namePattern.test(form.name.trim())) errors.name = '请输入 2–20 个中文或英文字母、空格或间隔号';
    if (!namePattern.test(form.emergencyName.trim())) errors.emergencyName = '请输入 2–20 个中文或英文字母、空格或间隔号';
    if (!/^1[3-9]\d{9}$/.test(form.emergencyPhone.trim())) errors.emergencyPhone = '请输入有效的 11 位中国大陆手机号';
    if (!form.safetyAccepted) errors.safetyAccepted = '请先确认参与要求与安全提醒';
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;
    if (isFull) {
      if (activity.recruitment.waitlistEnabled) { setIsWaitlisted(true); setModal('success'); }
      else { setActionNotice('报名期间名额已满，本活动未开启候补。'); setModal('notice'); }
      return;
    }
    setIsRegistered(true);
    setModal('success');
  };

  const closeModal = () => setModal(null);

  return (
    <main className="activity-detail-pc">
      <header className="detail-pc-topbar"><div className="detail-pc-topbar-inner">
        <a className="detail-pc-brand" href="../activity-list-pc/">步履不停</a>
        <nav aria-label="主导航"><a href="../activity-list-pc/" className="is-active">徒步路线</a><a href="#highlights">活动亮点</a><a href="#route">路线与行程</a></nav>
        <button className="detail-icon-button protolink-requirement-anchor" data-protolink-requirement-anchor="detail-share" onClick={handleShare} type="button"><RequirementMarker anchorId="detail-share" annotations={protolinkRequirementAnnotations} /><Share2 size={18} /><span>分享</span></button>
      </div></header>

      {shareFeedback === 'success' && <div className="detail-toast" role="status"><Copy size={16} /> 活动链接已复制，可分享给好友</div>}
      {shareFeedback === 'failure' && <div className="detail-share-fallback" role="alert"><div><CircleAlert size={17} /><b>复制失败，请手动复制链接</b></div><input aria-label="活动链接" readOnly value={window.location.href} /><button type="button" onClick={handleShare}>重试复制</button></div>}

      <div className="detail-pc-shell">
        <div className="detail-back-row"><a href="../activity-list-pc/"><ArrowLeft size={17} /> 返回活动列表</a><span><Sparkles size={15} /> 周末精选</span></div>
        <section className="detail-title-block protolink-requirement-anchor" data-protolink-requirement-anchor="detail-overview" aria-labelledby="detail-title"><RequirementMarker anchorId="detail-overview" annotations={protolinkRequirementAnnotations} /><p>{activity.type} <i /> {activity.destination}</p><h1 id="detail-title">{activity.title}</h1><div className="detail-meta-line"><CalendarDays size={17} /> {activity.timeLabel}<span /> <MapPin size={17} /> {activity.destination}</div></section>

        <div className="detail-pc-grid">
          <div className="detail-main-column">
            <section className="detail-gallery protolink-requirement-anchor" data-protolink-requirement-anchor="detail-gallery-load" aria-label="活动图片"><RequirementMarker anchorId="detail-gallery-load" annotations={protolinkRequirementAnnotations} />
              <img className="detail-gallery-main" src={activity.gallery[0]} alt="林间山路与远处群山" />
              <div className="detail-gallery-side"><img src={activity.gallery[1]} alt="云雾中的山脊" /><img src={activity.gallery[2]} alt="溪谷山路" /></div>
              {(activity.galleryLabels?.length || activity.galleryCaption) && <div className="detail-gallery-overlay"><div>{activity.galleryLabels?.map((label) => <span key={label}>{label}</span>)}</div>{activity.galleryCaption && <b>{activity.galleryCaption}</b>}</div>}
            </section>

            <section className="detail-load-card" aria-label="路线核心指标"><div><Footprints size={20} /><span>距离</span><b>{activity.route.distance}</b></div><div><Clock3 size={20} /><span>预计徒步</span><b>{activity.route.duration}</b></div><div><Mountain size={20} /><span>累计爬升</span><b>{activity.route.elevation.replace('累计爬升 ', '')}</b></div><div><Compass size={20} /><span>难度</span><b>{activity.route.difficulty}</b></div></section>

            <section className="detail-section protolink-requirement-anchor" id="highlights" data-protolink-requirement-anchor="detail-highlights-requirements"><RequirementMarker anchorId="detail-highlights-requirements" annotations={protolinkRequirementAnnotations} /><div className="detail-section-heading"><div><p>WALK WITH EASE</p><h2>这趟路，适合怎样的你？</h2></div></div><p className="detail-lead">{activity.route.summary}</p><div className="detail-highlight-list">{activity.highlights.map((highlight) => <span key={highlight}><Check size={15} /> {highlight}</span>)}</div><div className="detail-requirement"><ShieldCheck size={19} /><div><b>参与要求</b><p>{activity.recruitment.requirements}</p></div></div></section>

            <section className="detail-section protolink-requirement-anchor" id="route" data-protolink-requirement-anchor="detail-route-itinerary"><RequirementMarker anchorId="detail-route-itinerary" annotations={protolinkRequirementAnnotations} /><div className="detail-section-heading"><div><p>ROUTE PREVIEW</p><h2>先看懂路线，再决定出发</h2></div><button className="detail-text-button" type="button" onClick={() => setModal('route')}>查看完整路线 <Route size={16} /></button></div><div className="detail-map-preview" role="button" tabIndex={0} onClick={() => setModal('route')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setModal('route'); }} aria-label="打开完整路线视图"><RouteDiagram compact selectedId={selectedWaypoint} onSelect={setSelectedWaypoint} /><div className="detail-map-stats"><span>{activity.route.distance}</span><span>{activity.route.duration}</span><span>{activity.route.elevation}</span><span>{activity.route.difficulty}</span></div></div><p className="detail-route-summary"><MapPin size={17} /> {activity.route.summary}</p><div className="detail-risk-row"><CircleAlert size={18} /><span><b>需要留意：</b>{activity.preparation.risks.join('、')}</span></div></section>

            <section className="detail-section"><div className="detail-section-heading"><div><p>ITINERARY</p><h2>把一天走得明明白白</h2></div><span className="detail-terrain">{activity.route.terrain}</span></div><div className="detail-itinerary">{activity.route.waypoints.map((waypoint, index) => <button key={waypoint.id} className={`detail-itinerary-item ${selectedWaypoint === waypoint.id ? 'is-active' : ''}`} type="button" onClick={() => setSelectedWaypoint(waypoint.id)}><time>{waypoint.time}</time><span className="detail-timeline-dot">{index + 1}</span><div><b>{waypoint.title}</b><p>{waypoint.description}</p><small>{waypoint.note}</small></div></button>)}</div></section>

            <section className="detail-section detail-preparation-section protolink-requirement-anchor" data-protolink-requirement-anchor="detail-preparation"><RequirementMarker anchorId="detail-preparation" annotations={protolinkRequirementAnnotations} /><div className="detail-section-heading"><div><p>PREPARE WELL</p><h2>出发前，请把这些准备好</h2></div></div><div className="detail-preparation-grid"><article><MapPin size={19} /><h3>集合与交通</h3><p>{activity.preparation.meeting}</p><small>{activity.preparation.transport}</small></article><article><CloudSunIcon /><h3>天气与成行</h3><p>{activity.preparation.weather}</p><small>{activity.preparation.formationNotice}</small></article><article><ShieldCheck size={19} /><h3>安全保障</h3><p>{activity.preparation.safetyPlan}</p><small>不单独离队，遇不适及时告知领队。</small></article></div><div className="detail-gear-columns"><div><b>必备装备</b><p>{activity.preparation.requiredGear.map((gear) => <span key={gear}>{gear}</span>)}</p></div><div><b>建议携带</b><p>{activity.preparation.suggestedGear.map((gear) => <span key={gear}>{gear}</span>)}</p></div></div></section>

            <section className="detail-section detail-faq-section protolink-requirement-anchor" data-protolink-requirement-anchor="detail-faq"><RequirementMarker anchorId="detail-faq" annotations={protolinkRequirementAnnotations} /><div className="detail-section-heading"><div><p>FAQ</p><h2>常见问题</h2></div></div>{[['费用怎么支付？', '本期仅完成报名确认，不提供站内支付。报名成功后请以活动说明中的费用安排为准。'], ['下雨还会出发吗？', '天气以出发前提醒为准；出现暴雨或雷暴预警时，领队会更新活动安排。'], ['能否临时取消或修改报名？', '本期原型不提供取消或修改报名信息的能力，请在提交前确认时间与行程。']].map(([question, answer], index) => <div className="detail-faq" key={question}><button type="button" onClick={() => setOpenFaq(openFaq === index ? null : index)}>{question}{openFaq === index ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</button>{openFaq === index && <p>{answer}</p>}</div>)}</section>
          </div>

          <aside className="detail-aside"><div className="detail-signup-card protolink-requirement-anchor" data-protolink-requirement-anchor="detail-signup-state"><RequirementMarker anchorId="detail-signup-state" annotations={protolinkRequirementAnnotations} /><div className="detail-card-status"><span>{action.status}</span><b>{action.summary}</b></div><div className="detail-capacity"><UsersRound size={18} /><span>已有 <b>{joined}</b> 人报名，共 {activity.recruitment.capacity} 人</span><i><em style={{ width: `${Math.min(100, (joined / activity.recruitment.capacity) * 100)}%` }} /></i></div><div className="detail-signup-divider" /><div className="detail-fee"><div><span>活动费用</span><b>{activity.recruitment.fee}</b></div><button type="button" onClick={() => setIsFeeOpen(!isFeeOpen)}>{isFeeOpen ? '收起说明' : '费用说明'} <ChevronDown size={15} /></button></div>{isFeeOpen && <div className="detail-fee-details"><p>{activity.recruitment.feeNote}</p><div><b>费用包含</b>{activity.recruitment.included.map((item) => <span key={item}>{item}</span>)}</div><div><b>费用不含</b>{activity.recruitment.excluded.map((item) => <span key={item}>{item}</span>)}</div></div>}<p className="detail-deadline"><Clock3 size={16} /> {activity.registrationDeadline}</p><button className="detail-primary-action protolink-requirement-anchor" data-protolink-requirement-anchor="detail-signup-form" type="button" disabled={action.kind === 'disabled'} onClick={openAction}><RequirementMarker anchorId="detail-signup-form" annotations={protolinkRequirementAnnotations} />{action.label} {action.kind !== 'disabled' && <ArrowRight size={17} />}</button>{(action.kind === 'signup' || action.kind === 'waitlist') && <small>{action.kind === 'waitlist' ? '加入候补不占用确认名额。' : '提交报名成功即占用一个确认名额，本页不收款。'}</small>}</div><div className="detail-organizer-card"><img src={activity.organizer.avatar} alt="" /><div><span>{activity.organizer.identity}</span><h3>{activity.organizer.name}</h3><p>{activity.organizer.introduction}</p></div></div></aside>
        </div>
      </div>

      {modal === 'route' && <div className="detail-overlay" role="dialog" aria-modal="true" aria-label="完整路线"><section className="detail-route-modal"><header><div><span>{activity.title}</span><h2>每一段都看得见</h2></div><button onClick={closeModal} type="button" aria-label="关闭路线"><X size={22} /></button></header><RouteDiagram selectedId={selectedWaypoint} onSelect={setSelectedWaypoint} /><div className="detail-route-modal-body"><p>{activity.route.accessibilitySummary}</p><div className="detail-route-node-list">{activity.route.waypoints.map((waypoint) => <button className={selectedWaypoint === waypoint.id ? 'is-active' : ''} key={waypoint.id} type="button" onClick={() => setSelectedWaypoint(waypoint.id)}><span>{waypoint.time}</span><b>{waypoint.title}</b></button>)}</div>{selected && <article><span>{selected.time} · {selected.label}</span><h3>{selected.title}</h3><p>{selected.description}</p><small>{selected.note}</small></article>}</div></section></div>}
      {modal === 'notice' && <div className="detail-overlay" role="dialog" aria-modal="true" aria-label="活动提示"><section className="detail-notice-modal"><CircleAlert size={30} /><h2>{action.status}</h2><p>{actionNotice}</p><button className="detail-primary-action" type="button" onClick={closeModal}>我知道了</button></section></div>}
      {(modal === 'signup' || modal === 'success') && <div className="detail-overlay" role="dialog" aria-modal="true" aria-label={modal === 'signup' ? '提交报名' : isWaitlisted ? '加入候补成功' : '报名成功'}><section className="detail-signup-modal">{modal === 'signup' ? <><header><div><span>确认报名</span><h2>{activity.title}</h2><p>{activity.timeLabel} · {activity.destination}</p></div><button onClick={closeModal} type="button" aria-label="关闭报名表单"><X size={22} /></button></header><form onSubmit={submitSignup}><div className="detail-signup-overview"><span>当前 {joined}/{activity.recruitment.capacity} 人</span><b>{activity.recruitment.fee}</b><small>费用以活动说明为准，本页不收款。</small></div><label>报名人<input autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />{formErrors.name && <small className="detail-form-error">{formErrors.name}</small>}</label><div className="detail-form-row"><label>紧急联系人<input placeholder="填写可联系的其他人" value={form.emergencyName} onChange={(event) => setForm({ ...form, emergencyName: event.target.value })} />{formErrors.emergencyName && <small className="detail-form-error">{formErrors.emergencyName}</small>}</label><label>紧急联系电话<input inputMode="tel" autoComplete="tel" placeholder="11 位中国大陆手机号" value={form.emergencyPhone} onChange={(event) => setForm({ ...form, emergencyPhone: event.target.value })} />{formErrors.emergencyPhone && <small className="detail-form-error">{formErrors.emergencyPhone}</small>}</label></div><label className="detail-safety-check"><input type="checkbox" checked={form.safetyAccepted} onChange={(event) => setForm({ ...form, safetyAccepted: event.target.checked })} /> 我已阅读参与要求、风险提醒与出发准备，并承诺遵从领队的安全安排。</label>{formErrors.safetyAccepted && <p className="detail-form-error">{formErrors.safetyAccepted}</p>}{Object.keys(formErrors).length > 0 && <p className="detail-form-summary" role="alert">请检查并完成标记的报名信息。</p>}<button className="detail-primary-action" type="submit">提交报名 <Check size={17} /></button></form></> : <><div className="detail-success-icon"><Check size={32} /></div><h2>{isWaitlisted ? '已加入候补' : '报名已确认'}</h2><p>{isWaitlisted ? `你已加入「${activity.title}」候补名单，当前未占用确认名额。` : `你已加入「${activity.title}」，已占用一个确认名额。`}</p><div className="detail-success-summary"><span>活动时间<b>{activity.timeLabel}</b></span><span>集合地点<b>{activity.destination}</b></span><span>费用提示<b>费用以活动说明为准</b></span></div><button className="detail-primary-action" type="button" onClick={closeModal}>返回活动详情</button></>}</section></div>}
    </main>
  );
}

function CloudSunIcon() {
  return <span className="detail-weather-icon" aria-hidden="true">☼</span>;
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');
const pageRoot = createRoot(rootElement);
pageRoot.render(<DetailPcPage />);
if (import.meta.hot) import.meta.hot.dispose(() => pageRoot.unmount());
