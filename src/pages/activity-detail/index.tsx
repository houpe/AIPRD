/**
 * @name 【示例】活动详情页（移动端）
 */
import { FormEvent, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Clock3,
  Copy,
  Footprints,
  MapPin,
  Mountain,
  Route,
  Share2,
  ShieldCheck,
  UsersRound,
  X,
} from 'lucide-react';
import { getActivityDetail, getRouteDiagram } from './data/activityDetailMock';
import '../../styles/app.css';
import './style.css';

type Sheet = 'signup' | 'route' | 'success' | null;
type SignupForm = { name: string; emergencyName: string; emergencyPhone: string; safetyAccepted: boolean };

const params = new URLSearchParams(window.location.search);
const activity = getActivityDetail(params.get('activityId') ?? params.get('activity'));
const routeDiagram = getRouteDiagram(activity.route.waypoints);

function MobileRouteMap({ selectedId, onSelect, expanded = false }: { selectedId: string; onSelect: (id: string) => void; expanded?: boolean }) {
  const points = expanded ? activity.route.waypoints : routeDiagram.overview;
  return <div className={`m-detail-route-map ${expanded ? 'is-expanded' : ''}`} aria-label={activity.route.accessibilitySummary}>
    <i className="m-detail-contour one" /><i className="m-detail-contour two" /><i className="m-detail-contour three" />
    <svg viewBox="0 0 100 100" role="img" aria-label={`${activity.title}路线示意`}><path d={routeDiagram.path} /></svg>
    {points.map((point) => <button type="button" key={point.id} className={selectedId === point.id ? 'is-active' : ''} onClick={(event) => { event.stopPropagation(); onSelect(point.id); }} style={{ left: `${point.x}%`, top: `${point.y}%` }}><span /><b>{point.label}</b></button>)}
    <p><Route size={14} /> 路线示意 · 非导航地图</p>
  </div>;
}

function MobileActivityDetail() {
  const [sheet, setSheet] = useState<Sheet>(null);
  const [selectedWaypoint, setSelectedWaypoint] = useState(activity.route.waypoints[0]?.id ?? '');
  const [registered, setRegistered] = useState(false);
  const [showFee, setShowFee] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [shareFeedback, setShareFeedback] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [form, setForm] = useState<SignupForm>({ name: '林小满', emergencyName: '', emergencyPhone: '', safetyAccepted: false });
  const [errors, setErrors] = useState<Partial<Record<keyof SignupForm, string>>>({});
  const joined = activity.recruitment.joined + (registered ? 1 : 0);
  const remaining = activity.recruitment.capacity - joined;
  const selected = activity.route.waypoints.find((item) => item.id === selectedWaypoint) ?? activity.route.waypoints[0];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 180);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const share = async () => {
    try { await navigator.clipboard?.writeText(window.location.href); } catch { /* 剪贴板权限不影响原型反馈 */ }
    setShareFeedback(true);
    window.setTimeout(() => setShareFeedback(false), 2200);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Partial<Record<keyof SignupForm, string>> = {};
    if (!form.name.trim()) nextErrors.name = '请填写报名人姓名';
    if (!form.emergencyName.trim()) nextErrors.emergencyName = '请填写紧急联系人';
    if (!/^1\d{10}$/.test(form.emergencyPhone.trim())) nextErrors.emergencyPhone = '请输入 11 位紧急联系电话';
    if (!form.safetyAccepted) nextErrors.safetyAccepted = '请确认安全承诺';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setRegistered(true);
    setSheet('success');
  };

  return <main className="activity-detail-mobile">
    <section className="m-detail-screen" aria-label="活动详情">
      <div className={`m-detail-topbar ${scrolled ? 'is-solid' : ''}`}>
        <a href="../home/" aria-label="返回活动列表"><ArrowLeft size={22} /></a>
        <strong>{scrolled ? activity.title : ''}</strong>
        <button className="m-detail-annotation-anchor protolink-requirement-anchor" data-protolink-requirement-anchor="detail-share" type="button" aria-label="分享活动" onClick={share}><Share2 size={20} /><span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="9" data-protolink-requirement-anchor="detail-share" data-protolink-requirement-title="活动分享与复制反馈">9</span></button>
      </div>
      {shareFeedback && <div className="m-detail-toast" role="status"><Copy size={15} /> 已复制活动链接</div>}

      <section className="m-detail-hero protolink-requirement-anchor" data-protolink-requirement-anchor="detail-overview">
        
        <img src={activity.cover} alt="林间山路与远处群山" />
        <div className="m-detail-hero-copy"><span>{activity.type}</span><h1>{activity.title}</h1><p><MapPin size={15} /> {activity.destination}</p></div>
      <span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="1" data-protolink-requirement-anchor="detail-overview" data-protolink-requirement-title="活动身份与访问">1</span></section>

      <div className="m-detail-content">
        <section className="m-detail-decision-card protolink-requirement-anchor" data-protolink-requirement-anchor="detail-gallery-load" aria-label="核心行程信息">
          
          <div className="m-detail-date"><CalendarDays size={17} /><span>{activity.timeLabel}</span></div>
          <div className="m-detail-metric-row"><div><Footprints size={18} /><span>距离</span><b>{activity.route.distance}</b></div><div><Clock3 size={18} /><span>预计</span><b>{activity.route.duration}</b></div><div><Mountain size={18} /><span>爬升</span><b>{activity.route.elevation.replace('累计爬升 ', '')}</b></div></div>
          <div className="m-detail-status-row"><span><b>{activity.route.difficulty}</b></span><span>已有 <b>{joined}</b> / {activity.recruitment.capacity} 人</span></div>
        <span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="2" data-protolink-requirement-anchor="detail-gallery-load" data-protolink-requirement-title="首屏图片与路线负荷">2</span></section>

        <section className="m-detail-section protolink-requirement-anchor" data-protolink-requirement-anchor="detail-highlights-requirements">
          
          <div className="m-detail-section-title"><div><p>WALK WITH EASE</p><h2>适合轻轻走进山野</h2></div></div>
          <p className="m-detail-lead">{activity.route.summary}</p>
          <div className="m-detail-tag-list">{activity.highlights.map((item) => <span key={item}><Check size={14} /> {item}</span>)}</div>
          <div className="m-detail-need"><ShieldCheck size={19} /><p><b>参与要求</b>{activity.recruitment.requirements}</p></div>
        <span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="3" data-protolink-requirement-anchor="detail-highlights-requirements" data-protolink-requirement-title="活动亮点与参与要求">3</span></section>

        <section className="m-detail-section protolink-requirement-anchor" id="route" data-protolink-requirement-anchor="detail-route-itinerary">
          
          <div className="m-detail-section-title"><div><p>ROUTE PREVIEW</p><h2>路线与行程</h2></div><button type="button" onClick={() => setSheet('route')}>完整路线 <Route size={15} /></button></div>
          <div className="m-detail-map-button" role="button" tabIndex={0} onClick={() => setSheet('route')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setSheet('route'); }} aria-label="查看完整路线"><MobileRouteMap selectedId={selectedWaypoint} onSelect={setSelectedWaypoint} /><div><span>{activity.route.distance}</span><span>{activity.route.duration}</span><span>{activity.route.elevation}</span><span>{activity.route.difficulty}</span></div></div>
          <p className="m-detail-route-copy"><MapPin size={16} /> {activity.route.summary}</p>
          <p className="m-detail-risk"><CircleAlert size={16} /> <span><b>需要留意：</b>{activity.preparation.risks.join('、')}</span></p>
          <div className="m-detail-timeline">{activity.route.waypoints.map((waypoint, index) => <button type="button" onClick={() => setSelectedWaypoint(waypoint.id)} className={selectedWaypoint === waypoint.id ? 'is-active' : ''} key={waypoint.id}><time>{waypoint.time}</time><i>{index + 1}</i><span><b>{waypoint.title}</b><small>{waypoint.description}</small></span></button>)}</div>
        <span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="4" data-protolink-requirement-anchor="detail-route-itinerary" data-protolink-requirement-title="路线预览与行程联动">4</span></section>

        <section className="m-detail-section protolink-requirement-anchor" data-protolink-requirement-anchor="detail-preparation">
          
          <div className="m-detail-section-title"><div><p>GET READY</p><h2>出发前准备</h2></div></div>
          <div className="m-detail-info-list"><article><MapPin size={18} /><div><b>集合与交通</b><p>{activity.preparation.meeting}</p><small>{activity.preparation.transport}</small></div></article><article><span className="m-detail-sun">☼</span><div><b>天气与成行</b><p>{activity.preparation.weather}</p><small>{activity.preparation.formationNotice}</small></div></article><article><ShieldCheck size={18} /><div><b>安全保障</b><p>{activity.preparation.safetyPlan}</p></div></article></div>
          <div className="m-detail-gear"><b>必备装备</b><p>{activity.preparation.requiredGear.map((item) => <span key={item}>{item}</span>)}</p><b>建议携带</b><p>{activity.preparation.suggestedGear.map((item) => <span className="is-soft" key={item}>{item}</span>)}</p></div>
        <span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="5" data-protolink-requirement-anchor="detail-preparation" data-protolink-requirement-title="出发准备与风险说明">5</span></section>

        <section className="m-detail-section m-detail-organizer"><div className="m-detail-section-title"><div><p>ORGANIZER</p><h2>本次发起人</h2></div></div><article><img src={activity.organizer.avatar} alt="" /><div><span>{activity.organizer.identity}</span><h3>{activity.organizer.name}</h3><p>{activity.organizer.introduction}</p></div></article></section>

        <section className="m-detail-section m-detail-faq protolink-requirement-anchor" data-protolink-requirement-anchor="detail-faq"><div className="m-detail-section-title"><div><p>FAQ</p><h2>常见问题</h2></div></div>{[['费用怎么支付？', '本期仅完成报名确认，不提供站内支付。报名成功后请以活动说明中的费用安排为准。'], ['下雨还会出发吗？', '天气以出发前提醒为准；出现暴雨或雷暴预警时，领队会更新活动安排。'], ['能否临时取消或修改报名？', '本期原型不提供取消或修改报名信息的能力，请在提交前确认时间与行程。']].map(([question, answer], index) => <article key={question}><button type="button" onClick={() => setOpenFaq(openFaq === index ? null : index)}>{question}{openFaq === index ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</button>{openFaq === index && <p>{answer}</p>}</article>)}<span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="6" data-protolink-requirement-anchor="detail-faq" data-protolink-requirement-title="常见问题">6</span></section>
      </div>

      <footer className="m-detail-action-bar protolink-requirement-anchor" data-protolink-requirement-anchor="detail-signup-state"><div><span>{registered ? '已报名' : activity.recruitment.fee}</span><b>{registered ? '报名已确认' : `还剩 ${remaining} 个名额`}</b></div><button className="m-detail-signup-trigger protolink-requirement-anchor" data-protolink-requirement-anchor="detail-signup-form" type="button" onClick={() => setSheet(registered ? 'success' : 'signup')}>{registered ? '查看报名信息' : '立即报名'}<span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="8" data-protolink-requirement-anchor="detail-signup-form" data-protolink-requirement-title="报名表单与报名结果">8</span></button><span className="protolink-requirement-marker" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", width: "max-content", minWidth: "16px", height: "16px", flex: "0 0 auto", verticalAlign: "top", position: "var(--protolink-marker-position, absolute)" as import("react").CSSProperties["position"], inset: "var(--protolink-marker-inset, auto)", transform: "var(--protolink-marker-transform, none)", zIndex: "var(--protolink-marker-layer, 1)", background: "rgb(250, 173, 20)", color: "#fff", fontFamily: "Arial, sans-serif", fontSize: "10px", fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "0", textIndent: "0", lineHeight: "14px", whiteSpace: "nowrap", padding: "0 4px", borderRadius: "2px", border: 0, cursor: "pointer", margin: 0 }} data-protolink-requirement-marker="true" data-protolink-requirement-id="7" data-protolink-requirement-anchor="detail-signup-state" data-protolink-requirement-title="报名状态、名额与费用">7</span></footer>
    </section>

    {sheet === 'route' && <div className="m-detail-overlay m-detail-route-overlay" role="dialog" aria-modal="true" aria-label="完整路线"><section><header><div><span>{activity.title}</span><h2>每一段都看得见</h2></div><button type="button" onClick={() => setSheet(null)} aria-label="关闭路线"><X size={22} /></button></header><MobileRouteMap expanded selectedId={selectedWaypoint} onSelect={setSelectedWaypoint} /><div className="m-detail-route-sheet-body"><p>{activity.route.accessibilitySummary}</p><div className="m-detail-route-switcher">{activity.route.waypoints.map((waypoint) => <button type="button" key={waypoint.id} className={selectedWaypoint === waypoint.id ? 'is-active' : ''} onClick={() => setSelectedWaypoint(waypoint.id)}><span>{waypoint.time}</span>{waypoint.label}</button>)}</div>{selected && <article><span>{selected.time} · {selected.label}</span><h3>{selected.title}</h3><p>{selected.description}</p><small>{selected.note}</small></article>}</div></section></div>}

    {(sheet === 'signup' || sheet === 'success') && <div className="m-detail-overlay m-detail-form-overlay" role="dialog" aria-modal="true" aria-label={sheet === 'signup' ? '提交报名' : '报名成功'}><section className="m-detail-bottom-sheet">{sheet === 'signup' ? <><header><div><span>确认报名</span><h2>{activity.title}</h2><p>{activity.timeLabel}</p></div><button type="button" onClick={() => setSheet(null)} aria-label="关闭报名表单"><X size={21} /></button></header><form onSubmit={submit}><div className="m-detail-signup-overview"><span>当前 {joined}/{activity.recruitment.capacity} 人</span><b>{activity.recruitment.fee}</b><small>费用以活动说明为准，本页不收款。</small></div><label>报名人<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />{errors.name && <small>{errors.name}</small>}</label><label>紧急联系人<input placeholder="填写联系人姓名" value={form.emergencyName} onChange={(event) => setForm({ ...form, emergencyName: event.target.value })} />{errors.emergencyName && <small>{errors.emergencyName}</small>}</label><label>紧急联系电话<input inputMode="tel" placeholder="11 位手机号" value={form.emergencyPhone} onChange={(event) => setForm({ ...form, emergencyPhone: event.target.value })} />{errors.emergencyPhone && <small>{errors.emergencyPhone}</small>}</label><label className="m-detail-check"><input type="checkbox" checked={form.safetyAccepted} onChange={(event) => setForm({ ...form, safetyAccepted: event.target.checked })} /><span>我已阅读参与要求、风险提醒并承诺遵从领队安排</span></label>{errors.safetyAccepted && <p className="m-detail-form-error">{errors.safetyAccepted}</p>}<footer><button type="submit">提交报名 <Check size={17} /></button></footer></form></> : <><div className="m-detail-success"><i><Check size={31} /></i><h2>报名已确认</h2><p>你已加入「{activity.title}」，请留意出发前的活动提醒。</p><div><span>活动时间<b>{activity.timeLabel}</b></span><span>集合地点<b>{activity.destination}</b></span><span>费用提示<b>费用以活动说明为准</b></span></div><button type="button" onClick={() => setSheet(null)}>返回活动详情</button></div></>}</section></div>}
  </main>;
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');
const pageRoot = createRoot(rootElement);
pageRoot.render(<MobileActivityDetail />);
if (import.meta.hot) import.meta.hot.dispose(() => pageRoot.unmount());

