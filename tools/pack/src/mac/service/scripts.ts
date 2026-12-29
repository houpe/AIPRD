import { DEFAULT_SERVICE_LABEL, DEFAULT_SERVICE_PORT } from './layout.js';

/**
 * Pure string renderers for macOS launchd plist, URL-scheme login forwarder
 * (`.app` generated on-device — no prebuilt quarantined binary), and shell
 * installer entrypoints. Kept free of filesystem side effects for unit tests.
 */

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function plistStringDict(entries: Record<string, string>, indent: string): string {
  return Object.entries(entries)
    .map(([key, value]) => `${indent}<key>${xmlEscape(key)}</key>\n${indent}<string>${xmlEscape(value)}</string>`)
    .join('\n');
}

export function renderLaunchdPlist(input: {
  label?: string;
  nodePath: string;
  supervisorPath: string;
  serviceHome: string;
  dataDir: string;
  port: number;
  logPath: string;
  metadataUrl?: string | null;
  extraEnv?: Record<string, string>;
}): string {
  const label = input.label ?? DEFAULT_SERVICE_LABEL;
  const env: Record<string, string> = {
    HOME: process.env.HOME ?? '',
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    OD_SERVICE_MODE: '1',
    OD_SERVICE_HOME: input.serviceHome,
    OD_DATA_DIR: input.dataDir,
    OD_PORT: String(input.port),
    OD_BIND_HOST: '127.0.0.1',
    ...(input.metadataUrl ? { OD_SERVICE_UPDATE_METADATA_URL: input.metadataUrl } : {}),
    ...(input.extraEnv ?? {}),
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(input.nodePath)}</string>
    <string>${xmlEscape(input.supervisorPath)}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(input.serviceHome)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(input.logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(input.logPath)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${plistStringDict(env, '    ')}
  </dict>
</dict>
</plist>
`;
}

export const LOGIN_FORWARDER_BUNDLE_NAME = 'oneDesign Login.app';
export const LOGIN_FORWARDER_BUNDLE_ID = 'com.onedesign.browser-service.login-forwarder';

export function renderLoginForwarderInfoPlist(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleExecutable</key>
  <string>forwarder</string>
  <key>CFBundleIdentifier</key>
  <string>${LOGIN_FORWARDER_BUNDLE_ID}</string>
  <key>CFBundleName</key>
  <string>oneDesign Login</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSUIElement</key>
  <true/>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>${LOGIN_FORWARDER_BUNDLE_ID}.auth</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>onedesign</string>
        <string>opendesign</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;
}

/**
 * Receives `onedesign://auth/callback?token=...&state=...` from DingTalk OAuth
 * (the existing auth-server flow that desktop uses today) and hands the query
 * string to the local daemon's GET `/api/auth/dingtalk/complete` endpoint in the
 * user's browser. Zero server-side changes required.
 */
export function renderLoginForwarderScript(port = DEFAULT_SERVICE_PORT): string {
  return `#!/bin/sh
url="\${1:-}"
case "$url" in
  onedesign://auth/callback\\?*|opendesign://auth/callback\\?*)
    query="\${url#*\\?}"
    if [ -n "$query" ]; then
      exec /usr/bin/open "http://127.0.0.1:${port}/api/auth/dingtalk/complete?\${query}"
    fi
    ;;
esac
exec /usr/bin/open "http://127.0.0.1:${port}/"
`;
}

/** Double-clickable Finder installer for the installer zip (payload = service.tar.gz next to it). */
export function renderInstallCommandScript(version: string): string {
  return `#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ARCHIVE="$DIR/service.tar.gz"
if [ ! -f "$ARCHIVE" ]; then
  echo "未找到安装包 service.tar.gz，请完整解压整个安装包文件夹后再运行。"
  read -r -p "按回车键退出…" _
  exit 1
fi
TMP_DIR="$(mktemp -d /tmp/onedesign-install.XXXXXX)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT
echo "正在解压 oneDesign 本地服务 ${version} …"
/usr/bin/tar -xzf "$ARCHIVE" -C "$TMP_DIR"
chmod 0755 "$TMP_DIR/node/bin/node"
"$TMP_DIR/node/bin/node" "$TMP_DIR/service/install.mjs" install --version "${version}"
echo ""
echo "安装完成！浏览器稍后将自动打开。如果没有打开，请访问终端里显示的地址。"
read -r -p "按回车键关闭此窗口…" _ || true
`;
}

export function renderUninstallCommandScript(): string {
  return `#!/bin/bash
set -euo pipefail
SERVICE_HOME="\${OD_SERVICE_HOME:-$HOME/.onedesign-service}"
NODE_BIN="$SERVICE_HOME/runtime/node"
INSTALL_JS="$SERVICE_HOME/runtime/install.mjs"
if [ ! -x "$NODE_BIN" ] || [ ! -f "$INSTALL_JS" ]; then
  echo "未找到已安装的 oneDesign 本地服务（$SERVICE_HOME）。"
  read -r -p "按回车键退出…" _ || true
  exit 0
fi
"$NODE_BIN" "$INSTALL_JS" uninstall
echo "卸载完成。你的项目与文档数据已保留。"
read -r -p "按回车键关闭此窗口…" _ || true
`;
}

/**
 * Standalone bootstrap script for `curl -fsSL <url> | bash`.
 * Pins exact URL and sha256 at build time so the script needs no jq / python /
 * preinstalled Node on the target Mac.
 *
 * People run the command again on a Mac that already has the service, whether
 * to upgrade or because the service stopped, so it first reads what is
 * installed and only downloads when the payload is actually needed.
 */
export function renderBootstrapInstallScript(input: {
  version: string;
  tarballUrl: string;
  tarballSha256: string;
  port?: number;
  metadataUrl?: string;
}): string {
  const port = input.port ?? DEFAULT_SERVICE_PORT;
  return `#!/usr/bin/env bash
set -euo pipefail

VERSION="${input.version}"
TARBALL_URL="\${OD_SERVICE_TARBALL_URL:-${input.tarballUrl}}"
EXPECTED_SHA256="\${OD_SERVICE_TARBALL_SHA256:-${input.tarballSha256}}"
SERVICE_HOME="\${OD_SERVICE_HOME:-$HOME/.onedesign-service}"
PORT="\${OD_PORT:-${port}}"
URL="http://127.0.0.1:$PORT"

open_app() {
  if [ "\${OD_SERVICE_NO_OPEN:-}" != "1" ]; then open "$URL" || true; fi
}

# Braces are mandatory wherever a variable meets a non-ASCII character:
# macOS still ships bash 3.2, which under a UTF-8 locale folds the first
# byte of the following full-width character into the variable name.

# The version this Mac already has, read off the \`current\` symlink.
CURRENT_TARGET="$(readlink "$SERVICE_HOME/current" 2>/dev/null || true)"
INSTALLED_VERSION="\${CURRENT_TARGET##*/}"
# Captured before the match so an early-exiting grep cannot cut curl short
# under pipefail.
HEALTH="$(curl -fsS -m 2 "$URL/api/health" 2>/dev/null || true)"

if [ "$INSTALLED_VERSION" = "$VERSION" ]; then
  if printf '%s' "$HEALTH" | grep -qF \\"version\\":\\"$VERSION\\"; then
    echo "[oneDesign] 本地服务已安装并且正在运行：v\${VERSION}，无需重复安装。"
    echo "[oneDesign] 访问地址：\${URL}"
    open_app
    exit 0
  fi
  echo "[oneDesign] 本地服务已安装 v\${VERSION}，但当前没有在运行，正在重新启动 …"
  if [ -x "$SERVICE_HOME/current/node/bin/node" ] && [ -f "$SERVICE_HOME/current/service/install.mjs" ] \\
    && OD_SERVICE_HOME="$SERVICE_HOME" OD_PORT="$PORT" "$SERVICE_HOME/current/node/bin/node" "$SERVICE_HOME/current/service/install.mjs" install --version "$VERSION"; then
    exit 0
  fi
  echo "[oneDesign] 本地安装似乎不完整，改为重新下载安装 …"
elif [ -n "$INSTALLED_VERSION" ]; then
  echo "[oneDesign] 检测到已安装 v\${INSTALLED_VERSION}，准备升级到 v\${VERSION}（项目与钉钉登录会保留）…"
else
  echo "[oneDesign] 未检测到本地服务，开始安装 v\${VERSION} …"
fi

TMP_DIR="$(mktemp -d /tmp/onedesign-bootstrap.XXXXXX)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

echo "[oneDesign] 下载安装包 …"
curl --http1.1 -fL --retry 3 --connect-timeout 20 -o "$TMP_DIR/service.tar.gz" "$TARBALL_URL"

ACTUAL_SHA256="$(/usr/bin/shasum -a 256 "$TMP_DIR/service.tar.gz" | awk '{print $1}')"
if [ "$ACTUAL_SHA256" != "$EXPECTED_SHA256" ]; then
  echo "[oneDesign] 安装包校验失败（sha256 不一致），已中止。" >&2
  exit 1
fi

mkdir -p "$TMP_DIR/unpack"
/usr/bin/tar -xzf "$TMP_DIR/service.tar.gz" -C "$TMP_DIR/unpack"
chmod 0755 "$TMP_DIR/unpack/node/bin/node"

echo "[oneDesign] 安装并启动本地常驻服务 …"
OD_SERVICE_HOME="$SERVICE_HOME" OD_PORT="$PORT" "$TMP_DIR/unpack/node/bin/node" "$TMP_DIR/unpack/service/install.mjs" install --version "$VERSION"
`;
}
