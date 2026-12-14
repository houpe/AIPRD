/** @name 欢迎使用 ProtoLink */
import { useEffect, useRef, useState, type MouseEventHandler } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, Check, Copy, PanelsTopLeft } from 'lucide-react';
import logo from './assets/protolink-logo.png';
import qr from './assets/account-qr.png';
import forest from './assets/forest.jpg';
import detailPreview from './assets/prototype-preview.webp';
import './styles.css';

const deliveryPreviewUrl = 'https://pv.protolink.cn/8n0Api/';

function PromptCopy({ step, copied, onClick }: {
  step: number; copied: string; onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const id = 'prompt-' + step;
  return <button type="button" className={'button-copy' + (copied === id ? ' is-copied' : '')}
    data-copy={id} aria-label={`复制第 ${step} 步提示词`} title={copied === id ? '已复制' : '复制提示词'} onClick={onClick}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g className="copy-glyph"><rect x="8" y="8" width="12" height="13" rx="3"/><path d="M15.5 8V5.7A2.7 2.7 0 0 0 12.8 3H6.7A2.7 2.7 0 0 0 4 5.7v7.1A2.7 2.7 0 0 0 6.7 15.5H8"/></g>
      <path className="check-glyph" d="m5 12 4.5 4.5L19 7"/>
    </svg>
  </button>;
}

function WelcomePage() {
  const [copied, setCopied] = useState('');
  const [feedback, setFeedback] = useState({ kind: 'success', message: '' });
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy: MouseEventHandler<HTMLButtonElement> = async event => {
    const button = event.currentTarget;
    const source = document.getElementById(button.dataset.copy || '');
    if (!source) return;
    const isLink = source.id === 'preview-url';
    let ok = true;
    try {
      await navigator.clipboard.writeText(source.textContent || '');
    } catch {
      source.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(source);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      if (ok) {
        selection?.removeAllRanges();
        button.focus({ preventScroll: true });
      }
    }

    const success = isLink ? '原型链接已复制。' : button.getAttribute('aria-label') + '成功';
    const warning = isLink ? '已选中链接，请手动复制并在浏览器中打开。' : '复制失败，已选中提示词，请手动复制。';
    setCopied(ok ? source.id : '');
    setFeedback({ kind: ok ? 'success' : 'warning', message: ok ? success : warning });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setCopied('');
      setFeedback({ kind: 'success', message: '' });
    }, ok ? 2200 : 3500);
  };

  return <>
  <a className="skip-link" href="#practice">跳到上手练习</a>
    <main id="top">
      <section className="intro" aria-labelledby="hero-title">
        <div className="container hero">
          <div className="hero-copy">
            <h1 id="hero-title">欢迎使用 <img src={logo} alt="ProtoLink" width="1199" height="241" /></h1>
            <p className="hero-label">面向产品经理的 AI 原型工作流</p>
            <p className="hero-tagline">从产品方案设计，<br /><em>到可交付的原型</em></p>
            <p className="hero-description">在 AI 编辑器里设计方案、制作原型。用 ProtoLink 把原型页面、需求说明（spec.md）和页面资源放在同一个项目里，再通过需求标注和在线预览，把同一版成果分享给研发和测试。</p>
          </div>
          <aside className="wechat-card" id="wechat-support" aria-labelledby="wechat-title">
            <div className="wechat-copy">
              <h2 id="wechat-title">扫码加微信</h2>
              <p>获取最新版本、课程权益<br />和原型发布支持。</p>
            </div>
            <a className="wechat-qr" href={qr} target="_blank" rel="noopener" aria-label="打开微信二维码原图">
              <img src={qr} alt="使用微信扫描此二维码添加好友" width="480" height="480" />
            </a>
            <p className="wechat-note">添加时请备注 <strong>ProtoLink</strong></p>
          </aside>
        </div>
      </section>

      <section id="practice" className="practice" aria-labelledby="practice-title">
        <div className="container">
          <header className="practice-heading">
            <h2 className="practice-title" id="practice-title">ProtoLink 原型工作流<span>从需求到交付</span></h2>
            <p className="workflow-intro">和 AI 一起定方案、做原型，把带有需求标注的原型交给研发和测试。</p>
            <figure className="workflow-figure" aria-label="从需求到交付的四个阶段">
              <ol className="workflow-sequence">
                <li>
                  <div className="scene" aria-hidden="true">
                    <div className="brief-paper"><small>活动列表页方案</small><b>卡片点击行为</b><span>点击某项活动，进入<br /><mark>该活动的详情页。</mark></span></div>
                  </div>
                  <div className="stage-caption"><h3>定方案</h3><p>明确目标和业务规则</p><a href="#step-1">01 确认方案</a></div>
                </li>
                <li>
                  <div className="scene" aria-hidden="true">
                    <div className="activity-print"><div className="forest-strip"></div><b>云谷溪线轻徒步 <i>›</i></b></div>
                    <div className="spec-tab"><code>spec.md</code><span>打开对应详情</span></div>
                  </div>
                  <div className="stage-caption"><h3>做原型</h3><p>生成原型与需求说明</p><a href="#step-2">02 生成原型与说明</a></div>
                </li>
                <li>
                  <div className="scene mark-scene" aria-hidden="true">
                    <div className="anchored-card"><img src={forest} alt="" /><b>云谷溪线轻徒步</b><i>1</i></div>
                    <div className="annotation-note"><small>需求标注 · 详情跳转</small><span>点击卡片，打开所选活动。</span></div>
                  </div>
                  <div className="stage-caption"><h3>标需求</h3><p>把规则标到对应位置</p><a href="#step-3">03 确认清单</a><span className="step-join">→</span><a href="#step-4">04 挂角标</a></div>
                </li>
                <li>
                  <div className="scene" aria-hidden="true">
                    <div className="preview-window"><small>在线预览</small><div><span>徒步约伴</span><b>云谷溪线轻徒步</b><i>1</i></div></div>
                  </div>
                  <div className="stage-caption"><h3>交付迭代</h3><p>发布本轮原型与标注</p><a href="#step-5">05 交付迭代</a></div>
                </li>
              </ol>
            </figure>
          </header>

          <h2 className="practice-title" id="case-guide-title">跟着案例，走完从需求到交付的全流程</h2>
          <section className="case-delivery" id="case-delivery" aria-labelledby="case-delivery-title">
            <span className="case-delivery-icon" aria-hidden="true"><PanelsTopLeft size={22} strokeWidth={1.6} /></span>
            <div className="case-delivery-link">
              <h3 id="case-delivery-title">原型示例</h3>
              <a id="preview-url" href={deliveryPreviewUrl} target="_blank" rel="noopener noreferrer">{deliveryPreviewUrl}</a>
              <button type="button" onClick={copy} className="case-preview-copy" data-copy="preview-url" aria-label="复制原型链接">
                {copied === 'preview-url' ? <><Check size={14} aria-hidden="true" />已复制</> : <><Copy size={14} aria-hidden="true" />复制</>}
              </button>
            </div>
            <a className="case-delivery-open" href={deliveryPreviewUrl} target="_blank" rel="noopener noreferrer">查看原型<ArrowUpRight size={16} aria-hidden="true" /></a>
          </section>
          <section className="case-layout" id="project-case" aria-labelledby="case-title">
            <a className="case-crop" href={detailPreview} target="_blank" rel="noopener" aria-label="查看徒步约伴已有的移动端活动详情页原图"><img src={detailPreview} alt="云谷溪线轻徒步活动详情页" width="1523" height="1059" loading="lazy" /></a>
            <div className="case-overview">
              <p className="case-label">项目案例</p>
              <hgroup className="case-intro">
                <h3 id="case-title">徒步约伴</h3>
                <p>帮助用户找到徒步活动，了解路线、集合地点和报名条件。</p>
              </hgroup>
              <p><strong>案例目标</strong>项目已有电脑端和移动端的活动详情页。通过 ProtoLink 工作流，和 AI 一起补齐电脑端活动列表页，让用户能从列表找到活动、查看详情并返回，最终交付带需求标注的原型。</p>
            </div>
          </section>

          <div className="step-list">
            <article className="step" id="step-1" aria-labelledby="step-1-title">
              <header className="step-heading">
                <h3 id="step-1-title"><span className="step-number">01</span><span>整理并确认方案</span></h3>
              </header>
              <div className="step-guide">
                <p>告诉 AI 谁会用这个页面、要完成什么任务。它会用 <code>brief-design</code> 技能，参考现有页面、示例数据和设计规范，起草方案并列出待定项。比如，集合地点要放在活动卡片上，还是点进详情再看？你做出取舍后，AI 会把结论整理成产品方案（Brief），交给你确认。</p>
                <p>已有确认方案，或只调整一处文案、样式，可以直接进入第 2 步。</p>
              </div>
              <div className="prompt-box">
                <div className="prompt-toolbar">
                  <span>提示词</span>
                  <PromptCopy copied={copied} onClick={copy} step={1} />
                </div>
                <pre className="prompt" id="prompt-1" tabIndex={0}>参考现有活动详情页，帮我出一份电脑端活动列表页方案。列表要支持搜索和筛选，卡片要展示用户挑选活动所需的关键信息。</pre>
              </div>
            </article>

            <article className="step" id="step-2" aria-labelledby="step-2-title">
              <header className="step-heading">
                <h3 id="step-2-title"><span className="step-number">02</span><span>生成原型，同步页面需求说明</span></h3>
              </header>
              <div className="step-guide">
                <p>把已确认的产品方案交给 AI。它会用 <code>prototype-spec</code> 技能生成可交互原型，并在页面所在目录生成或更新需求说明（<code>spec.md</code>）。规则有调整时，AI 会按你确认的规则同步更新原型和说明。</p>
                <p>搜一个活动，试一次筛选，再点进详情并返回，看看结果是否符合方案。</p>
              </div>
              <div className="prompt-box">
                <div className="prompt-toolbar">
                  <span>提示词</span>
                  <PromptCopy copied={copied} onClick={copy} step={2} />
                </div>
                <pre className="prompt" id="prompt-2" tabIndex={0}>按刚确认的方案，帮我做一个电脑端活动列表页原型，同步页面需求说明，再把 ProtoLink 项目预览链接发给我。</pre>
              </div>
            </article>

            <article className="step" id="step-3" aria-labelledby="step-3-title">
              <header className="step-heading">
                <h3 id="step-3-title"><span className="step-number">03</span><span>整理并确认标注清单</span></h3>
              </header>
              <div className="step-guide">
                <p>让 AI 根据本次需求范围生成标注内容。它会用 <code>requirement-annotation</code> 技能，对照原型和 <code>spec.md</code>，把每条规则的页面位置、生效条件和预期结果整理成标注清单，交给你确认。确认时，看清单是否覆盖活动卡片、详情跳转和空状态，以及每条规则是否与需求说明一致。</p>
              </div>
              <div className="prompt-box">
                <div className="prompt-toolbar">
                  <span>提示词</span>
                  <PromptCopy copied={copied} onClick={copy} step={3} />
                </div>
                <pre className="prompt" id="prompt-3" tabIndex={0}>按已确认的需求，帮我整理电脑端活动列表页的标注清单，写清每条标在哪里、要说明什么。整理好发我确认。</pre>
              </div>
            </article>

            <article className="step" id="step-4" aria-labelledby="step-4-title">
              <header className="step-heading">
                <h3 id="step-4-title"><span className="step-number">04</span><span>把标注挂到原型上</span></h3>
              </header>
              <div className="step-guide">
                <p>让 AI 按已确认的清单，把每条标注挂到原型的对应位置。打开本地预览，点开编号角标，核对标注的位置和内容，再确认本轮要交付的页面和入口。</p>
              </div>
              <div className="prompt-box">
                <div className="prompt-toolbar">
                  <span>提示词</span>
                  <PromptCopy copied={copied} onClick={copy} step={4} />
                </div>
                <pre className="prompt" id="prompt-4" tabIndex={0}>按刚确认的清单，把需求标到电脑端活动列表页的对应位置。</pre>
              </div>
            </article>

            <article className="step" id="step-5" aria-labelledby="step-5-title">
              <header className="step-heading">
                <h3 id="step-5-title"><span className="step-number">05</span><span>交付迭代</span></h3>
              </header>
              <div className="step-guide">
                <p>完成原型设计和需求标注后，可以让 AI 根据本次需求范围创建迭代，把要交付的页面放在一起，并设置预览入口。在本地确认入口、页面顺序和标注后，再发布到 ProtoLink 空间。</p>
                <p>打开发布后的在线链接，从列表进入「云谷溪线轻徒步」详情再返回，点开卡片角标查看跳转规则。确认后，把这条链接发给研发和测试。</p>
              </div>
              <div className="prompt-box">
                <div className="prompt-toolbar">
                  <span>提示词</span>
                  <PromptCopy copied={copied} onClick={copy} step={5} />
                </div>
                <pre className="prompt" id="prompt-5" tabIndex={0}>新建一个叫「电脑端活动列表」的迭代，包含电脑端活动列表页和电脑端活动详情页。建好后发布到 ProtoLink 云空间，把在线预览链接发给我。</pre>
              </div>
              <a className="back-to-top" href="#top" id="guide-end">
                <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 3h12M10 16V7m-4 4 4-4 4 4"/></svg>
                返回页首
              </a>
            </article>
          </div>
        </div>
      </section>
    </main>

    <div className="copy-status" data-kind={feedback.kind} role="status" aria-live="polite" aria-atomic="true">{feedback.message}</div>
  </>;
}

createRoot(document.getElementById('root')!).render(<WelcomePage />);
