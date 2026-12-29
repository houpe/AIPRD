import { describe, expect, it } from "vitest";

import { installOutcomeTitle } from "@/mac/service/runtime/install.js";

const VERSION = "0.27.7-e2e.9";

describe("install outcome title", () => {
  it("calls it an installation only where nothing was installed before", () => {
    expect(installOutcomeTitle(undefined, VERSION)).toBe(`本地服务安装完成（v${VERSION}）`);
  });

  it("names both versions on an upgrade", () => {
    expect(installOutcomeTitle("0.27.7-e2e.8", VERSION)).toBe(`本地服务已从 v0.27.7-e2e.8 升级到 v${VERSION}`);
  });

  it("calls it a restart when the installed version is set up again", () => {
    expect(installOutcomeTitle(VERSION, VERSION)).toBe(`本地服务已重新启动（v${VERSION}）`);
  });
});
