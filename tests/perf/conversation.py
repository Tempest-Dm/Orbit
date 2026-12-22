"""Mede builds de produção sem servidor, credenciais ou chamadas a provedores."""
import mimetypes
import os
import shutil
import sys
from pathlib import Path
from statistics import median
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ORIGIN = "http://127.0.0.1:5500"
PAIRS, BATCHES, RUNS = 100, 24, 3
MODEL = "orbit:groq-fast"


def mock_routes(page, dist):
    messages = []
    for i in range(PAIRS):
        messages.extend([
            dict(role="user", content=f"Como verificar o pedido {i}?"),
            dict(role="assistant", model=MODEL, status="complete",
                 content=f"**Pedido {i}**\n```js\nvalidar({i})\n```"),
        ])
    chat = dict(id="teste", title="Pedidos", updated=1, messages=messages)
    workspace = dict(revision=1, state=dict(theme="dark", model=MODEL, system="",
                                           active=chat["id"], chats=[chat]))

    def respond(route):
        request = route.request
        if not request.url.startswith(ORIGIN + "/"):
            return route.abort()
        path = urlsplit(request.url).path
        if path == "/api/auth/me":
            return route.fulfill(json=dict(user=dict(id="p", name="Ana", avatar="",
                                                     email="ana@example.org")))
        if path == "/api/workspace/revision":
            return route.fulfill(json=dict(revision=workspace["revision"]))
        if path == "/api/workspace":
            if request.method == "PUT":
                workspace.update(state=request.post_data_json["state"],
                                 revision=workspace["revision"] + 1)
            return route.fulfill(json=workspace)
        if path.startswith("/api/"):
            return route.fulfill(status=404, json={})
        file = (dist / (path[1:] or "index.html")).resolve()
        if file.is_relative_to(dist) and file.is_file():
            return route.fulfill(path=file, content_type=mimetypes.guess_type(file)[0])
        return route.abort()

    page.route("**/*", respond)
    page.add_init_script(r"""
        localStorage.setItem('orbit-appearance-v1:p', JSON.stringify({boot:'instant', profile:'static'}));
        const original = window.fetch;
        window.fetch = async (url, options) => {
            if (url !== '/api/orbit/chat') return original(url, options);
            window.requestBody = JSON.parse(options.body);
            const body = new ReadableStream({start(controller) {
                const encoder = new TextEncoder();
                const send = data => controller.enqueue(encoder.encode('data: ' + data + '\n\n'));
                window.chunk = content => send(JSON.stringify({choices:[{delta:{content}}]}));
                window.finish = () => { send('[DONE]'); controller.close(); };
            }});
            return new Response(body, {headers:{'content-type':'text/event-stream'}});
        };
        window.stream = async count => {
            const bubble = document.querySelector('.message.assistant:last-child .bubble');
            for (let i = 0; i < count; i++) {
                // Um envio só começa quando o lote anterior chegou ao DOM.
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(Error('Lote não exibido')), 4000);
                    const observer = new MutationObserver(() => {
                        if (bubble.textContent.endsWith('item ' + i)) {
                            observer.disconnect();
                            clearTimeout(timeout);
                            resolve();
                        }
                    });
                    observer.observe(bubble, {subtree:true, childList:true, characterData:true});
                    chunk('\n- item ' + i);
                });
            }
        };
    """)


def measure(browser, dist):
    page = browser.new_page(viewport=dict(width=1440, height=900), locale="pt-BR",
                            reduced_motion="reduce", permissions=["clipboard-read", "clipboard-write"])
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)
    mock_routes(page, dist)
    page.goto(ORIGIN)
    page.locator(".orbit-shell:not([inert]) .composer textarea").fill("E o próximo?")
    page.evaluate("() => document.fonts.ready")
    page.keyboard.press("Enter")
    page.locator(".message:last-child .loading").wait_for()
    messages = page.locator(".messages article")
    expect(messages).to_have_count(2 * PAIRS + 2)
    page.evaluate(r"chunk('```js\nvalidar(')")
    code = messages.last.locator("pre code")
    expect(code).to_have_text("validar(")
    messages.last.get_by_label("Quebrar linhas").click()
    page.evaluate(r"chunk('100)\n```\n')")
    expect(code).to_have_text("validar(100)")
    page.evaluate("stream(4)")
    session = page.context.new_cdp_session(page)
    session.send("Performance.enable")

    def script_ms():
        metrics = session.send("Performance.getMetrics")["metrics"]
        return 1000 * next(m["value"] for m in metrics if m["name"] == "ScriptDuration")

    start = script_ms()
    page.evaluate("n => stream(n)", BATCHES)
    elapsed = script_ms() - start
    page.evaluate("finish()")
    expect(messages.last.locator("li")).to_have_count(4 + BATCHES)
    expect(page.locator(".actions button", has_text="Tentar novamente")).to_have_count(1)
    expect(messages.last.get_by_label("Quebrar linhas")).to_have_attribute("aria-pressed", "true")
    messages.last.get_by_label("Copiar código").click()
    assert page.evaluate("navigator.clipboard.readText()") == "validar(100)"
    messages.nth(1).get_by_label("Copiar código").click()
    assert page.evaluate("navigator.clipboard.readText()") == "validar(0)"
    messages.last.get_by_text("Tentar novamente").click()
    page.locator(".message:last-child .loading").wait_for()
    assert page.evaluate("requestBody.messages.at(-1).content") == "E o próximo?"
    page.evaluate("chunk('Segunda resposta'); finish()")
    expect(messages.last.locator(".bubble")).to_have_text("Segunda resposta")
    messages.nth(3).get_by_text("Criar cópia").click()
    expect(messages).to_have_count(4)
    messages.nth(2).get_by_text("Editar em cópia").click()
    page.get_by_label("Editar mensagem").fill("Pedido revisado")
    page.get_by_text("Enviar em nova conversa").click()
    page.locator(".message:last-child .loading").wait_for()
    assert page.evaluate("requestBody.messages.at(-1).content") == "Pedido revisado"
    page.evaluate("chunk('Revisado'); finish()")
    expect(messages.last.locator(".bubble")).to_have_text("Revisado")
    expect(messages).to_have_count(4)
    assert not errors, errors
    page.close()
    return round(elapsed / BATCHES, 3)


if __name__ == "__main__":
    results = {Path(p).resolve(): [] for p in sys.argv[1:] or ["dist"]}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"))
        print(f"Chromium {browser.version} | {PAIRS * 2} mensagens | {BATCHES} lotes por execução")
        for run in range(RUNS):
            for dist in reversed(results) if run % 2 else results:
                sample = measure(browser, dist)
                results[dist].append(sample)
                print(dist, sample, "ms de script/lote", flush=True)
        browser.close()
    for dist, values in results.items():
        print(dist, "mediana", median(values), "ms de script/lote")
