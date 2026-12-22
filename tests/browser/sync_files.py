"""Após npm run build, execute python -B tests/browser/sync_files.py com Playwright e Chromium."""
import json
import os
import shutil
from queue import Queue
from subprocess import PIPE, Popen
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from account import HERE, USER, capture, click, logged_in, login, me, register

FIRST = "Horta na varanda"
REMOTE = "Irrigação de manhã"
LOCAL = "Sementes de salsa"
FOLLOW_UP = "Quando colher?"
NAME = "Anotações da horta.txt"
CONTENT = "Terça-feira, regar os vasos.\n".encode()


def workspace(page, uid):
    result = page.request.get("/api/workspace", headers={"X-Orbit-User": uid})
    assert result.ok
    return result.json()


def answer(page, prompt):
    page.locator(".assistant .bubble").get_by_text("Resposta sobre " + prompt, exact=True).wait_for()


def send(page, prompt):
    page.locator(".composer textarea").fill(prompt)
    click(page, "Enviar mensagem")
    answer(page, prompt)
    page.locator('[title="Histórico sincronizado"]').wait_for()


def sync_history(first, second, uid):
    send(first, FIRST)
    second.locator(".sync-check").click()
    answer(second, FIRST)
    expect(second.locator(".history-row")).to_have_count(1)
    capture(second, "historico-sincronizado")
    print("OK histórico salvo no primeiro contexto e recebido no segundo sem recarregar")

    # Um rascunho mantém a segunda sessão na revisão anterior até a decisão da pessoa.
    editor = second.locator(".composer textarea")
    editor.fill(LOCAL)
    send(first, REMOTE)
    saved = workspace(first, uid)
    second.locator(".sync-check").click()
    second.locator('.sync-check[title^="Atualização disponível"]').wait_for()
    expect(editor).to_have_value(LOCAL)
    with second.expect_response(
        lambda r: r.url.endswith("/api/workspace") and r.request.method == "PUT"
    ) as result:
        click(second, "Enviar mensagem")
    assert result.value.status == 409
    answer(second, LOCAL)
    second.get_by_role("button", name="Carregar do servidor").wait_for()
    capture(second, "conflito")
    with second.expect_download() as copy:
        click(second, "Baixar cópia local")
    assert copy.value.suggested_filename == "orbit-copia-local.json"
    state = json.loads(copy.value.path().read_bytes())
    messages = [m["content"] for m in state["chats"][0]["messages"]]
    assert messages == [FIRST, "Resposta sobre " + FIRST, LOCAL, "Resposta sobre " + LOCAL], messages
    assert workspace(second, uid) == saved

    prompts = []

    def accept(dialog):
        prompts.append(dialog.type)
        dialog.accept()

    second.on("dialog", accept)
    try:
        second.route("**/api/workspace", lambda route: route.abort("internetdisconnected"), times=1)
        click(second, "Carregar do servidor")
        second.get_by_text("Sua cópia local foi mantida", exact=False).wait_for()
        answer(second, LOCAL)
        assert prompts == ["confirm"], prompts
        prompts.clear()
        click(second, "Carregar do servidor")
        answer(second, REMOTE)
    finally:
        second.remove_listener("dialog", accept)
    assert prompts == ["confirm"], prompts
    logged_in(second)
    answer(second, REMOTE)
    expect(second.locator(".composer textarea")).to_have_value("")
    expect(second.locator("body")).not_to_contain_text(LOCAL)
    assert workspace(second, uid) == saved
    print("OK edição preservada, conflito 409, cópia local íntegra e recuperação do servidor", prompts)

    # A próxima edição da sessão recuperada deve partir da revisão recém-carregada.
    first.get_by_role("button", name="Editar em cópia").first.click()
    draft = first.get_by_label("Editar mensagem")
    draft.fill("Rascunho de edição")
    send(second, FOLLOW_UP)
    first.locator(".sync-check").click()
    first.locator('.sync-check[title^="Atualização disponível"]').wait_for()
    expect(draft).to_have_value("Rascunho de edição")
    first.locator(".edit-message").get_by_role("button", name="Cancelar").click()
    first.locator(".sync-check").click()
    answer(first, FOLLOW_UP)
    updated = workspace(first, uid)
    assert updated["revision"] > saved["revision"]
    messages = [m["content"] for m in updated["state"]["chats"][0]["messages"]]
    assert messages == [FIRST, "Resposta sobre " + FIRST, REMOTE, "Resposta sobre " + REMOTE,
                        FOLLOW_UP, "Resposta sobre " + FOLLOW_UP]
    print("OK retomada de gravação e sincronização no sentido inverso")


def manage_files(first, second, uid):
    saved = workspace(first, uid)
    requests = []
    for page in (first, second):
        page.on("request", lambda req: requests.append(req.url))
        click(page, "Meus arquivos")
        page.get_by_text("Você ainda não salvou arquivos.", exact=True).wait_for()
    second.set_viewport_size({"width": 390, "height": 844})
    for action in ("Cancelar", "Salvar arquivo"):
        with first.expect_file_chooser() as chooser:
            click(first, "Adicionar arquivo")
        chooser.value.set_files({"name": NAME, "mimeType": "text/plain", "buffer": CONTENT})
        first.get_by_text(NAME, exact=True).wait_for()
        if action == "Cancelar":
            capture(first, "arquivo-selecionado")
        click(first, action)
        if action == "Cancelar":
            expect(first.get_by_text(NAME, exact=True)).to_have_count(0)
            assert not any(url.endswith("/files/upload") for url in requests)
    first.get_by_text("Arquivo salvo.", exact=True).wait_for()
    headers = {"X-Orbit-User": uid}
    library = first.request.get("/api/files", headers=headers).json()
    assert library["used"] == len(CONTENT) and library["count"] == 1
    download_path = "/api/files/" + library["files"][0]["id"]
    capture(first, "arquivo-salvo")
    click(second, "Atualizar arquivos")
    second.get_by_text(NAME, exact=True).wait_for()
    capture(second, "arquivo-mobile")
    with second.expect_download() as download:
        click(second, "Baixar " + NAME)
    assert download.value.suggested_filename == NAME
    assert download.value.path().read_bytes() == CONTENT
    click(second, "Excluir " + NAME)
    click(second, "Cancelar")
    second.get_by_text(NAME, exact=True).wait_for()
    click(second, "Excluir " + NAME)
    capture(second, "exclusao-mobile")
    click(second, "Excluir arquivo")
    second.get_by_text("Arquivo excluído. Espaço liberado.", exact=True).wait_for()
    click(first, "Atualizar arquivos")
    first.get_by_text("Você ainda não salvou arquivos.", exact=True).wait_for()
    assert first.request.get(download_path, headers=headers).status == 404
    assert first.request.get("/api/files", headers=headers).json()["used"] == 0
    assert workspace(first, uid) == saved
    assert not any(url.endswith("/orbit/chat") for url in requests)
    print("OK seleção, cancelamento, envio, download idêntico no celular, exclusão e atualização")


def run(browser, origin, mail):
    errors = []

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            route.continue_()
        else:
            errors.append("Acesso externo bloqueado")
            route.abort()

    def new_page():
        ctx = browser.new_context(
            base_url=origin, viewport={"width": 1440, "height": 900}, locale="pt-BR",
            reduced_motion="reduce", service_workers="block",
        )
        ctx.set_default_timeout(10000)
        ctx.on("weberror", lambda err: errors.append(str(err.error)))
        ctx.route("**/*", local_only)
        return ctx.new_page()

    first, second = new_page(), new_page()
    register(first, mail, USER, "Camila")
    login(first)
    assert me(second) is None
    login(second)
    uid = me(first)["id"]
    assert me(second)["id"] == uid
    def session(page):
        return next(c["value"] for c in page.context.cookies() if c["name"] == "orbit_session")

    assert session(first) != session(second)
    sync_history(first, second, uid)
    manage_files(first, second, uid)
    assert not errors, errors


def main():
    mail = Queue()

    def read_fixture(stream):
        for line in stream:
            mail.put(line)
        mail.put(None)

    with Popen(["node", HERE / "sync_fixture.mjs"], stdout=PIPE, text=True, encoding="utf-8") as server:
        try:
            Thread(target=read_fixture, args=(server.stdout,), daemon=True).start()
            ready = mail.get(timeout=10)
            if not ready:
                raise RuntimeError("O servidor de teste não iniciou. Confira a porta e a pasta dist.")
            origin = json.loads(ready)["origin"]
            with sync_playwright() as pw:
                chromium = os.environ.get("ORBIT_CHROMIUM") or shutil.which("chromium")
                browser = pw.chromium.launch(executable_path=chromium)
                try:
                    run(browser, origin, mail)
                finally:
                    browser.close()
        finally:
            server.terminate()


if __name__ == "__main__":
    main()
