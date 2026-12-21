const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const out = mkdtempSync(join(tmpdir(), 'orbit-appearance-'));
try {
  execFileSync(
    process.execPath,
    [
      process.env.ORBIT_TSC || require.resolve('typescript/bin/tsc'),
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'commonjs',
      '--lib',
      'ES2022,DOM',
      '--outDir',
      out,
      'src/core/appearance.ts',
      'src/core/conversation.ts',
    ],
    { stdio: 'inherit' },
  );
  const {
    parseAppearance,
    defaultAppearance,
    contrast,
    readAppearance,
    writeAppearance,
    APPEARANCE_KEY,
    applyAppearance,
  } = require(join(out, 'appearance.js'));
  assert.equal(defaultAppearance().accent, '#76ECD4');
  assert.equal(defaultAppearance().profile, 'balanced');
  assert.equal(parseAppearance({ profile: 'premium', scene: true }).homeScene, false);
  assert.equal(parseAppearance({ homeScene: true }).homeScene, true);
  assert.equal(parseAppearance(null, true).theme, 'light');
  const bad = parseAppearance({
    theme: 'invalid',
    accent: 'url(evil)',
    font: 999,
    glow: -1,
    profile: 'x',
    scene: 'yes',
    nodes: 100,
    customBg: '#bad',
    speed: 0,
    sideWidth: -1,
    name: 'x'.repeat(100),
    apiKey: 'secret',
  });
  assert.equal(bad.accent, '#76ECD4');
  assert.equal(bad.font, 22);
  assert.equal(bad.glow, 0);
  assert.equal(bad.nodes, 24);
  assert.equal(bad.speed, 0.25);
  assert.equal(bad.sideWidth, 200);
  assert.equal(bad.name.length, 48);
  assert.equal(bad.apiKey, undefined);
  assert.equal(bad.scene, true);
  assert.ok(contrast('#F1F4F6', '#080A0C') > 4.5);
  const store = new Map();
  global.localStorage = { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
  const a = {
    ...defaultAppearance(),
    theme: 'holo',
    accent: '#28D994',
    panel: true,
    rain: false,
    customColors: true,
  };
  writeAppearance(a);
  assert.deepEqual(readAppearance(), a);
  assert.ok(store.has(APPEARANCE_KEY));
  store.set(APPEARANCE_KEY, 'bad');
  assert.equal(readAppearance().theme, 'nexus');
  const css = {};
  global.document = { documentElement: { dataset: {}, style: { setProperty: (k, v) => (css[k] = v) } } };
  applyAppearance(a);
  assert.equal(css['--accent'], '#28D994');
  assert.equal(css['--bg'], a.customBg);
  const { branchChat } = require(join(out, 'conversation.js'));
  const original = {
    id: 'old',
    title: 'Test',
    updated: 1,
    messages: [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'answer', status: 'complete' },
      { role: 'user', content: 'next' },
    ],
  };
  const branch = branchChat(original, 0, 'new', 2, 'edited');
  assert.equal(branch.messages[0].content, 'edited');
  assert.equal(branch.messages.length, 1);
  assert.equal(original.messages[0].content, 'hello');
  assert.equal(original.messages.length, 3);
  assert.equal(branchChat(original, 1, 'new', 2, 'bad'), null);
  assert.equal(branchChat(original, -1, 'new', 2), null);
  assert.equal(branchChat(original, 1, 'new', 2).messages.length, 2);
  console.log('PASS: non-destructive conversation branching and editing.');
  console.log('PASS: appearance defaults, theme validation, contrast, persistence and CSS tokens.');
} finally {
  rmSync(out, { recursive: true, force: true });
}
