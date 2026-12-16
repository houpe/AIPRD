import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

// Pin the upstream web client. The editor runs locally, including its shape libraries.
const version = '32.8.8';
const digest = 'cc6328e611ed6c5ccb9d8573ddbe07c5c3f0b4f6a37dde02eb01ff81e121ef98';
const apps = resolve(import.meta.dirname, '../apps');
const root = join(apps, 'web/public/drawio');
const target = join(root, version + '-local');

async function install() {
  if (existsSync(join(target, 'index.html')) || !existsSync(join(apps, 'web/package.json'))) return;
  const zip = createRequire(join(apps, 'daemon/package.json'))('jszip');
  const source = process.env.DRAWIO_WAR;
  const bytes = source ? readFileSync(source) : await download();
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Invalid draw.war digest');
  const archive = await zip.loadAsync(bytes);
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(join(root, 'install-'));
  try {
    for (const name of Object.keys(archive.files)) {
      if (name.endsWith('/') || !/^(index\.html$|shortcuts\.svg$|(?:js|images|img|math4|mxgraph|resources|shapes|stencils|styles|templates)\/)/.test(name)) continue;
      const file = join(temp, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, await archive.files[name].async('nodebuffer'));
    }
    // Offline mode skips the plugin callback queue. Enable only the same-origin host hook.
    const bootstrap = join(temp, 'js/bootstrap.js');
    const script = readFileSync(bootstrap, 'utf8');
    writeFileSync(bootstrap, script.replace('App.main();', 'App.initPluginCallback(); App.main();'));
    renameSync(temp, target);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function download() {
  const response = await fetch('https://github.com/jgraph/drawio/releases/download/v' + version + '/draw.war', {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

await install();
