// Run after installing dependencies: npm run test:core
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const out = mkdtempSync(join(tmpdir(), 'orbit-core-'));
(async () => {
  try {
    const tsc = process.env.ORBIT_TSC || require.resolve('typescript/bin/tsc');
    execFileSync(
      process.execPath,
      [
        tsc,
        '--strict',
        '--target',
        'ES2022',
        '--module',
        'commonjs',
        '--lib',
        'ES2022,DOM,DOM.Iterable',
        '--outDir',
        out,
        'src/core/types.ts',
        'src/core/destination.ts',
        'src/core/storage.ts',
        'src/core/models.ts',
        'src/core/puter.ts',
        'src/core/registry.ts',
      ],
      { stdio: 'inherit' },
    );
    writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
    const { parseState, fresh, loadState, saveState, KEY } = require(join(out, 'storage.js'));
    const { contextFor, streamChat } = require(join(out, 'puter.js'));
    const { normalizeModels } = require(join(out, 'models.js'));
    const { filterCatalog, mergeCatalog } = require(join(out, 'registry.js'));
    const dynamic = {
      id: 'orbit:openrouter-model:vendor/text:free',
      name: 'Free Text',
      provider: 'openrouter',
      source: 'openrouter',
    };
    const discovered = {
      id: 'discovered:groq:other',
      name: 'Other',
      provider: 'groq',
      source: 'groq',
      selectable: false,
    };
    const catalog = mergeCatalog([], [dynamic, discovered], ['openrouter', 'groq']);
    assert.deepEqual(filterCatalog(catalog, 'free text', 'openrouter', true), [dynamic]);
    assert.equal(filterCatalog(catalog, 'other', 'groq', true).length, 0);
    assert.deepEqual(filterCatalog(catalog, 'other', 'groq', false), [discovered]);
    assert.ok(!mergeCatalog(catalog, [], ['openrouter']).some((m) => m.id === dynamic.id));
    const { FREE, AUTO, GROQ_FAST, GROQ_REASONING, GEMINI, MULTI, streamGateway, canFallback } = require(
      join(out, 'gateway.js'),
    );
    const { compactModel, describeDestination } = require(join(out, 'destination.js'));
    const { defaults, modelName } = require(join(out, 'models.js'));
    assert.equal(compactModel(modelName(GROQ_FAST, defaults)), 'GPT OSS 20B');
    assert.equal(compactModel(modelName(GROQ_REASONING, defaults)), 'GPT OSS 120B');
    assert.equal(describeDestination(undefined, defaults), undefined);
    const pending = { requested: MULTI, status: 'Aguardando rota' };
    assert.equal(describeDestination(pending, defaults).provider, 'Sem destino');
    assert.deepEqual(
      describeDestination({ ...pending, target: GROQ_FAST, status: 'Concluído' }, defaults),
      {
        name: 'GPT OSS 20B',
        provider: 'Groq',
        route: 'groq-fast',
        status: 'Concluído',
      },
    );
    assert.equal(describeDestination({ ...pending, target: '' }, defaults).provider, 'Puter');
    assert.equal(
      describeDestination({ ...pending, target: dynamic.id }, catalog).route,
      'openrouter-model:vendor/text:free',
    );
    const chat = {
      id: 'test',
      title: 'Test',
      updated: 1,
      messages: [
        { role: 'user', content: '7392' },
        { role: 'assistant', content: 'ok', status: 'complete', model: 'model-a' },
        { role: 'assistant', content: 'bad', status: 'error' },
        { role: 'assistant', content: 'partial', status: 'pending' },
      ],
    };
    const state = parseState({ ...fresh(), chats: [chat], active: 'test', theme: 'light' });
    assert.equal(state.chats[0].messages[3].status, 'stopped');
    assert.equal(state.active, 'test');
    assert.equal(state.theme, 'light');
    assert.throws(() => parseState({ chats: [chat, chat] }));
    assert.throws(() =>
      parseState({ chats: [{ ...chat, messages: [{ role: 'system', content: 'invalid' }] }] }),
    );
    const data = new Map();
    global.localStorage = { getItem: (k) => data.get(k) || null, setItem: (k, v) => data.set(k, v) };
    saveState(state);
    assert.ok(data.has(KEY));
    assert.deepEqual(loadState(), state);
    assert.deepEqual(
      contextFor(chat, 'system').map((m) => m.content),
      ['system', '7392', 'ok'],
    );
    assert.equal(
      normalizeModels([
        { id: 'a', puterId: 'provider:a', name: 'A' },
        { id: 'image', modalities: { output: ['image'] } },
      ]).some((m) => m.id === 'provider:a'),
      true,
    );
    assert.equal(
      normalizeModels([{ id: 'image', modalities: { output: ['image'] } }]).some(
        (m) => m.id === 'image',
      ),
      false,
    );
    const options = [];
    global.window = {
      puter: {
        ai: {
          chat: async (context, opt) => {
            options.push(opt);
            return (async function* () {
              yield { type: 'text', text: 'A' };
              yield { type: 'text', text: 'B' };
            })();
          },
        },
      },
    };
    let text = '';
    await streamChat(contextFor(chat, ''), 'model-a', new AbortController().signal, (t) => (text += t));
    assert.equal(text, 'AB');
    await streamChat(contextFor(chat, ''), 'model-b', new AbortController().signal, () => {});
    assert.deepEqual(
      options.map((o) => o.model),
      ['model-a', 'model-b'],
    );
    const c = new AbortController();
    text = '';
    await streamChat([], '', c.signal, (t) => {
      text += t;
      c.abort();
    });
    assert.equal(text, 'A');
    assert.equal('model' in options[2], false);
    assert.equal(canFallback({ status: 402 }), true);
    assert.equal(canFallback({ code: 'insufficient_funds' }), true);
    assert.equal(canFallback(new Error('unknown')), false);
    let requested = 0;
    global.fetch = async (url, opts) => {
      requested++;
      assert.equal(url, '/api/orbit/chat');
      assert.ok(opts.signal);
      return new Response('data: {"choices":[{"delta":{"content":"free"}}]}\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };
    global.window.puter.ai.chat = async () => {
      throw { status: 402 };
    };
    let selected = '';
    text = '';
    await streamGateway(
      contextFor(chat, ''),
      AUTO,
      new AbortController().signal,
      (t) => (text += t),
      (m) => (selected = m),
    );
    assert.equal(text, 'free');
    assert.equal(selected, FREE);
    assert.equal(requested, 1);
    const { puterHealth, resetPuterHealth } = require(join(out, 'gateway.js'));
    assert.ok(puterHealth().blockedUntil > Date.now());
    resetPuterHealth();
    global.window.puter.ai.chat = async () => {
      return (async function* () {
        yield { type: 'text', text: 'partial' };
        throw { status: 402 };
      })();
    };
    await assert.rejects(
      streamGateway(
        [],
        AUTO,
        new AbortController().signal,
        () => {},
        () => {},
      ),
    );
    assert.equal(requested, 1);
    const visited = [];
    const selectedModels = [];
    global.fetch = async (url, opts) => {
      const route = JSON.parse(opts.body).route;
      visited.push(route);
      return route === 'openrouter-free'
        ? new Response('{"error":"quota"}', { status: 429 })
        : route === 'groq-fast'
          ? new Response('{"error":"Groq is not configured."}', { status: 503 })
          : new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
              headers: { 'Content-Type': 'text/event-stream' },
            });
    };
    text = '';
    await streamGateway(
      contextFor(chat, ''),
      MULTI,
      new AbortController().signal,
      (t) => (text += t),
      (m) => selectedModels.push(m),
    );
    assert.equal(text, 'ok');
    assert.deepEqual(visited, ['openrouter-free', 'groq-fast', 'gemini-lite']);
    assert.deepEqual(selectedModels, [FREE, GROQ_FAST, GEMINI]);
    visited.length = 0;
    await streamGateway(
      [],
      GROQ_REASONING,
      new AbortController().signal,
      () => {},
      () => {},
    );
    assert.deepEqual(visited, ['groq-reasoning']);
    let attempts = 0;
    global.fetch = async () => {
      attempts++;
      return new Response(
        'data: {"choices":[{"delta":{"content":"partial"}}]}\n\ndata: {"error":{}}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
    await assert.rejects(
      streamGateway(
        [],
        MULTI,
        new AbortController().signal,
        () => {},
        () => {},
      ),
    );
    assert.equal(attempts, 1);
    global.fetch = async () => new Response('{"error":"Unauthorized"}', { status: 401 });
    await assert.rejects(
      streamGateway(
        [],
        MULTI,
        new AbortController().signal,
        () => {},
        () => {},
      ),
      /Unauthorized/,
    );
    const {
      optimizeContext,
      plan,
      defaultPrefs,
      SMART,
      CODE,
      FREE_MODE,
      QWEN,
      CF_GLM,
      parsePrefs,
      allowed,
    } = require(join(out, 'advanced.js'));
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'old '.repeat(1000) },
      { role: 'assistant', content: 'old answer' },
      { role: 'user', content: 'latest' },
    ];
    const optimized = optimizeContext(history, 100);
    assert.deepEqual(
      optimized.messages.map((m) => m.content),
      ['system', 'latest'],
    );
    assert.equal(optimized.omitted, 2);
    assert.equal(optimizeContext(history, 0).messages.length, 4);
    assert.equal(plan(SMART, [{ role: 'user', content: 'debug python' }], defaultPrefs())[0], QWEN);
    assert.equal(plan(CODE, [], { ...defaultPrefs(), disabled: ['groq'] })[0], GEMINI);
    assert.ok(!plan(FREE_MODE, [], defaultPrefs()).includes(CF_GLM));
    assert.ok(plan(FREE_MODE, [], { ...defaultPrefs(), cloudflare: true }).includes(CF_GLM));
    assert.equal(allowed('gpt-5', { ...defaultPrefs(), disabled: ['puter'] }), false);
    assert.deepEqual(parsePrefs({ disabled: ['groq', 'bogus'], contextBudget: -3 }).disabled, ['groq']);
    for (const mode of [MULTI, SMART]) {
      let requests = 0;
      global.fetch = async () => {
        requests++;
        return Response.json({ error: 'Cota interna', code: 'ORBIT_DAILY_LIMIT' }, { status: 429 });
      };
      await assert.rejects(
        streamGateway(
          contextFor(chat, ''),
          mode,
          new AbortController().signal,
          () => {},
          () => {},
        ),
        (err) => err.code === 'ORBIT_DAILY_LIMIT',
      );
      assert.equal(requests, 1);
    }
    let smartAttempts = 0;
    global.fetch = async () => {
      smartAttempts++;
      return smartAttempts === 1
        ? new Response('{"error":"Unavailable"}', { status: 503 })
        : new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
            headers: { 'Content-Type': 'text/event-stream' },
          });
    };
    await streamGateway(
      [{ role: 'user', content: 'debug python' }],
      SMART,
      new AbortController().signal,
      () => {},
      () => {},
    );
    assert.equal(smartAttempts, 2);
    console.log('PASS: context optimizer, smart routing, provider settings and fallback.');
    console.log(
      'PASS: gateway routing, opt-in fallback and no retry after partial output (mock providers).',
    );
    console.log(
      'PASS: migration, validation, persistence, context, catalog, streaming, model switching and cancellation (mock SDK).',
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
