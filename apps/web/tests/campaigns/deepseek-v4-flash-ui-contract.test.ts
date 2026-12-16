import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const entryShellSource = readFileSync(
  resolve(process.cwd(), 'src/components/EntryShell.tsx'),
  'utf8',
);
const entryNavRailSource = readFileSync(
  resolve(process.cwd(), 'src/components/EntryNavRail.tsx'),
  'utf8',
);
const appSource = readFileSync(
  resolve(process.cwd(), 'src/App.tsx'),
  'utf8',
);
const workbenchCampaignBadgeSource = readFileSync(
  resolve(process.cwd(), 'src/components/WorkbenchCampaignBadge.tsx'),
  'utf8',
);
const entryLayoutStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/home/entry-layout.css'),
  'utf8',
);
const modelSwitcherSource = readFileSync(
  resolve(process.cwd(), 'src/components/InlineModelSwitcher.tsx'),
  'utf8',
);
const homeViewSource = readFileSync(
  resolve(process.cwd(), 'src/components/HomeView.tsx'),
  'utf8',
);
const campaignModalSource = readFileSync(
  resolve(process.cwd(), 'src/components/DeepSeekV4FlashCampaign.tsx'),
  'utf8',
);
const campaignModalStyles = readFileSync(
  resolve(process.cwd(), 'src/components/DeepSeekV4FlashCampaign.module.css'),
  'utf8',
);

describe('DeepSeek V4 Flash workbench campaign entry', () => {
  it('removes the Go-only media branch from the active campaign modal', () => {
    expect(campaignModalSource).not.toContain('unpkg.com');
    expect(campaignModalSource).not.toContain('/go-plan/');
    expect(campaignModalSource).not.toContain('styles.goWelcome');
  });

  it('keeps the DeepSeek workbench badge unmounted by the entry shell', () => {
    // oneDesign：不接入上游 AMR 运营投放，入口壳体不再渲染活动角标。
    expect(entryShellSource).not.toContain('<WorkbenchCampaignBadge');
    expect(entryShellSource).not.toContain('deepSeekV4FlashCampaignAudience');
    expect(workbenchCampaignBadgeSource).toContain('deepseek-campaign-pricing-badge');
    expect(workbenchCampaignBadgeSource).not.toContain("kind === 'go'");
    expect(workbenchCampaignBadgeSource).not.toContain('goPlanCopy.workbenchBadge');
    expect(workbenchCampaignBadgeSource).toContain("t('campaign.deepseekV4Flash.workbenchBadge')");
    expect(workbenchCampaignBadgeSource).toContain("t('campaign.deepseekV4Flash.workbenchBadgeAria')");
    expect(workbenchCampaignBadgeSource).not.toContain("subscriptionAudience === 'unpaid'");
    expect(workbenchCampaignBadgeSource).not.toContain('goPlanCampaignVisibility.visible');
  });

  it('leaves the top-right corner clear of campaign chrome', () => {
    // oneDesign：首页右上角不显示套餐角标 / 活动悬停入口。
    expect(entryShellSource).toContain('topRightSlot={null}');
    expect(entryShellSource).not.toContain('topRightCampaignAudience');
    expect(entryShellSource).not.toContain('homeCampaignHostsVisible');
    expect(entryNavRailSource).toMatch(
      /export function WorkspaceTopRightAccountCluster[\s\S]*?leadingSlot=\{null\}/,
    );
    expect(entryNavRailSource).not.toContain('<WorkbenchCampaignBadge');
  });

  it('removes every CMS touchpoint host', () => {
    // oneDesign：远程 touchpoint（角标 / 悬停入口 / 弹窗）一律不挂载。
    expect(entryShellSource).not.toContain('<ProductionCampaignBadge');
    expect(entryShellSource).not.toContain('<ProductionCampaignHover');
    expect(entryNavRailSource).not.toContain('ProductionCampaignBadge');
    expect(appSource).not.toContain('<TestCampaignModal');
    expect(appSource).not.toContain('<ProductionCampaignModal');
  });

  it('sends both Go and paid DeepSeek badges to public Pricing', () => {
    expect(entryShellSource).not.toContain('amrPlansUrlForWorkspace');
    expect(workbenchCampaignBadgeSource).toContain('goPlanPricingUrl(locale)');
    expect(workbenchCampaignBadgeSource).toContain("'deepseek_workbench_badge'");
    expect(workbenchCampaignBadgeSource).toContain("'noopener,noreferrer'");
    // The destination comes from the active app locale rather than pinning one
    // language into a link shown to every locale.
    expect(workbenchCampaignBadgeSource).not.toContain('open-design.ai/zh/pricing');
  });

  it('reuses the existing DeepSeek badge treatment without Go-only chrome', () => {
    const badgeRule = entryLayoutStyles.match(
      /\.entry-deepseek-campaign-badge\s*\{([^}]*)\}/,
    )?.[1];

    expect(badgeRule).toContain('color: var(--brand-text)');
    expect(badgeRule).toContain('border: 1px solid color-mix(in srgb, var(--brand) 42%, var(--border))');
    expect(badgeRule).toContain('background: color-mix(in srgb, var(--brand-soft) 82%, var(--bg-panel))');
    expect(badgeRule).toContain('border-radius: var(--radius-pill)');
    expect(entryLayoutStyles).toContain('.entry-deepseek-campaign-badge::before');
    expect(entryLayoutStyles).toContain('background: var(--brand-text)');
    expect(entryLayoutStyles).toContain('.entry-deepseek-campaign-badge svg');
    expect(workbenchCampaignBadgeSource).toContain('className="entry-deepseek-campaign-badge"');
    expect(entryLayoutStyles).not.toContain('.entry-go-campaign-new');
    expect(entryLayoutStyles).not.toContain('.entry-go-campaign-badge');
    expect(badgeRule).not.toContain('color: var(--green)');
    expect(badgeRule).not.toContain('background: transparent');
  });

  it('carries a campaign-specific attribution id into the model upgrade flow', () => {
    expect(modelSwitcherSource).toContain("'deepseek_model_switcher_upgrade'");
    expect(modelSwitcherSource).toContain('attributedAmrUrl(');
    expect(modelSwitcherSource).toContain('campaignNeedsUpgrade');
  });

  it('does not mount the DeepSeek campaign modal', () => {
    // oneDesign：不显示上游套餐活动弹窗。
    expect(homeViewSource).not.toContain('<DeepSeekV4FlashCampaign');
    expect(homeViewSource).not.toContain('deepSeekV4FlashCampaignAudience');
    expect(entryShellSource).not.toContain('deepSeekV4FlashCampaignAudience');
  });

  it('re-arms the unseen modal when the user returns to the home view', () => {
    // Leaving home closes the dialog WITHOUT marking it seen; the open
    // effect must therefore re-run on the activity flip, not only on the
    // audience settling.
    expect(campaignModalSource).toMatch(/\}, \[active, activeCampaignId, audience\]\);/);
    expect(campaignModalSource).toMatch(
      /if \(!active \|\| !modalOpen \|\| audience === 'unknown'/,
    );
  });

  it('does not wire the campaign model switch callback', () => {
    // oneDesign：活动弹窗已移除，不再接线「立即使用」模型切换。
    expect(entryShellSource).not.toContain('applyDeepSeekCampaignModel');
    expect(homeViewSource).not.toContain('onDeepSeekV4FlashCampaignUseNow');
  });

  it('keeps every campaign surface free of URL-parameter reads (product decision)', () => {
    const campaignLibSource = readFileSync(
      resolve(process.cwd(), 'src/campaigns/deepseek-v4-flash.ts'),
      'utf8',
    );
    // The former URL review backdoors (campaign / audience / usage override
    // parameters) were removed for good. Campaign visibility comes from the
    // real window and the real audience only; pre-launch review happens by
    // temporarily overriding the startAt constant, never through a URL.
    for (const source of [campaignLibSource, campaignModalSource, modelSwitcherSource]) {
      expect(source).not.toContain('URLSearchParams');
      expect(source).not.toContain('location.search');
    }
    // The remaining reserved presentation branch stays, but without any
    // trigger that could be driven from a URL.
    expect(modelSwitcherSource).toContain('const campaignNeedsUpgrade = false;');
  });

  it('keeps DeepSeek analytics for paid and unpaid campaign audiences', () => {
    expect(workbenchCampaignBadgeSource).toContain('trackDeepSeekCampaignBadgeSurfaceView');
    expect(workbenchCampaignBadgeSource).toContain('trackDeepSeekCampaignBadgeClick');
    expect(workbenchCampaignBadgeSource).toContain('attributedAmrUrl(pricingUrl, attribution, deviceId)');
    expect(workbenchCampaignBadgeSource).toContain('user_state: audience');
    expect(workbenchCampaignBadgeSource).toContain("page !== 'home'");
    expect(modelSwitcherSource).toContain('trackDeepSeekCampaignModelBenefitSurfaceView');
    expect(modelSwitcherSource).toContain('trackExecutionSettingsPopoverClick');
  });
});
