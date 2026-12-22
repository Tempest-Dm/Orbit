"""Regressão de conta no Chromium. Veja docs/CONTA.md para executar localmente."""
import json
import os
import re
import shutil
from pathlib import Path
from queue import Queue
from subprocess import PIPE, Popen
from threading import Thread

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
OUTPUT = os.environ.get("ORBIT_TEST_SHOTS")
USER = "camila@example.org"
OWNER = "admin@example.org"
PASSWORD = "Teste-local-2040"
UPDATED = "Teste-local-2041"
PROMPT = "Como cultivar manjericão?"


def click(page, label):
    page.get_by_role("button", name=label, exact=True).click()


def capture(page, name):
    page.evaluate("document.fonts.ready")
    if OUTPUT:
        page.screenshot(path=Path(OUTPUT) / (name + ".png"), animations="disabled")
    assert page.evaluate("""() => [document.documentElement, ...document.querySelectorAll('dialog[open]')]
        .every(el => el.scrollWidth <= el.clientWidth + 1)"""), name


def logged_in(page):
    page.locator(".orbit-shell:not([inert]) .composer").wait_for()


def me(page):
    return page.request.get("/api/auth/me").json()["user"]


def open_link(page, mail, email, kind):
    letter = json.loads(mail.get(timeout=5))
    assert letter["to"] == email and letter["kind"] == kind
    assert letter["url"].startswith(page.url.split("?")[0] + "#" + kind + "=")
    page.goto(letter["url"])


def register(page, mail, email, name):
    page.goto("/?cadastro")
    page.locator("#name").fill(name)
    page.locator("#email").fill(email)
    page.locator("#password").fill(PASSWORD)
    click(page, "Criar conta")
    page.get_by_role("heading", name="Confira seu e-mail").wait_for()
    open_link(page, mail, email, "verify")
    click(page, "Confirmar e-mail")
    page.get_by_text("E-mail confirmado! Entre para começar.").wait_for()


def login(page, password=PASSWORD, email=USER, denied=False):
    page.goto("/?acesso#login")
    page.locator("#email").fill(email)
    page.locator("#password").fill(password)
    click(page, "Entrar")
    if denied:
        expect(page.get_by_role("alert")).to_contain_text("E-mail ou senha incorretos")
        expect(page.locator("#password")).to_have_value("")
        assert me(page) is None
    else:
        logged_in(page)
        assert me(page)["email"] == email


def profile(page):
    if page.viewport_size["width"] <= 760:
        click(page, "Abrir menu")
    click(page, "Meu perfil")
    page.get_by_role("dialog", name="Meu perfil").wait_for()


def edit_profile(page):
    profile(page)
    photo = page.locator('dialog input[type="file"]')
    photo.set_input_files({"name": "ruim.png", "mimeType": "image/png", "buffer": b"x"})
    expect(page.get_by_role("alert")).to_contain_text("Use uma imagem")
    photo.set_input_files(HERE.parents[1] / "public" / "orbit-192.png")
    page.locator(".profile-head img").wait_for()
    page.locator("#profileName").fill("Camila Oliveira")
    click(page, "Salvar alterações")
    page.get_by_text("Perfil atualizado.", exact=True).wait_for()
    capture(page, "perfil")
    click(page, "Remover")
    expect(page.get_by_text("Perfil atualizado.", exact=True)).to_have_count(0)
    page.reload()
    logged_in(page)
    profile(page)
    expect(page.locator("#profileName")).to_have_value("Camila Oliveira")
    assert page.locator(".profile-head img").evaluate("img => img.naturalWidth") == 240
    click(page, "Remover")
    click(page, "Salvar alterações")
    page.get_by_text("Perfil atualizado.", exact=True).wait_for()
    assert me(page)["avatar"] == ""
    page.keyboard.press("Escape")
    expect(page.locator(".my-account .portrait")).to_have_text("CO")


def revoked(page):
    assert me(page) is None
    page.reload()
    page.locator(".auth-page").wait_for()
    expect(page.locator(".composer")).to_have_count(0)


def sessions(page, other):
    login(other)
    profile(page)
    click(page, "Sessões")
    items = page.locator(".account-sessions > ul > li")
    expect(items).to_have_count(2)
    expect(items.first).to_contain_text("Esta sessão")
    capture(page, "sessoes")
    page.get_by_role("button", name=re.compile("^Encerrar sessão ")).click()
    expect(items).to_have_count(1)
    revoked(other)
    login(other)
    click(page, "Atualizar")
    expect(items).to_have_count(2)
    click(page, "Encerrar outras sessões")
    expect(items).to_have_count(1)
    revoked(other)
    page.locator(".account-sessions summary").click()
    expect(page.locator(".account-sessions details")).to_contain_text("Outras sessões encerradas")
    expect(page.locator(".account-sessions details")).to_contain_text("Sessão encerrada à distância")
    assert me(page)["email"] == USER
    page.keyboard.press("Escape")


def pending_history(page):
    # Falha apenas na gravação. Login, perfil e resposta simulada seguem disponíveis.
    def offline(route):
        if route.request.method == "PUT":
            route.abort("internetdisconnected")
        else:
            route.continue_()

    page.route("**/api/workspace", offline)
    page.locator(".composer textarea").fill(PROMPT)
    click(page, "Enviar mensagem")
    page.get_by_text("Resposta local de teste.", exact=True).wait_for()
    page.get_by_role("button", name="Baixar cópia local").wait_for()
    profile(page)
    dialogs = []
    requests = []

    def dismiss(dialog):
        dialogs.append((dialog.type, dialog.message))
        dialog.dismiss()

    def post(request):
        if request.method == "POST" and "/api/auth/" in request.url:
            requests.append(request.url)

    page.on("dialog", dismiss)
    page.on("request", post)
    click(page, "Sair da conta")
    assert len(dialogs) == 1
    click(page, "Segurança")
    page.locator("#currentPassword").fill(PASSWORD)
    page.locator("#password").fill(UPDATED)
    click(page, "Alterar senha")
    click(page, "Dados")
    page.get_by_text("As alterações pendentes ficam fora", exact=False).wait_for()
    click(page, "Excluir minha conta")
    page.locator("#confirmation").fill("EXCLUIR")
    page.locator("#currentPassword").fill(PASSWORD)
    click(page, "Excluir definitivamente")
    page.remove_listener("dialog", dismiss)
    page.remove_listener("request", post)
    assert len(dialogs) == 3 and not requests
    assert all(kind == "confirm" and "Baixar cópia local" in text for kind, text in dialogs)
    assert me(page)["email"] == USER
    page.keyboard.press("Escape")
    with page.expect_download() as download:
        click(page, "Baixar cópia local")
    backup = json.loads(download.value.path().read_text(encoding="utf-8"))
    assert backup["chats"][0]["messages"][0]["content"] == PROMPT
    page.unroute("**/api/workspace", offline)
    page.locator('[title="Histórico sincronizado"]').wait_for(timeout=20000)


def export_data(page):
    click(page, "Meus arquivos")
    page.get_by_role("button", name="Adicionar arquivo").wait_for()
    page.locator('dialog input[type="file"]').set_input_files(
        {"name": "teste.txt", "mimeType": "text/plain", "buffer": b"ficticio"}
    )
    click(page, "Salvar arquivo")
    page.get_by_text("Arquivo salvo.", exact=True).wait_for()
    page.keyboard.press("Escape")
    profile(page)
    click(page, "Dados")
    capture(page, "dados")
    page.locator("#currentPassword").fill(UPDATED)
    click(page, "Exportar dados")
    expect(page.locator("dialog").get_by_role("alert")).to_contain_text("senha atual está incorreta")
    expect(page.locator("#currentPassword")).to_have_value("")
    page.locator("#currentPassword").fill(PASSWORD)
    with page.expect_download() as download:
        click(page, "Exportar dados")
    assert download.value.suggested_filename == "orbit-dados-pessoais.json"
    raw = download.value.path().read_text(encoding="utf-8")
    data = json.loads(raw)
    assert data["format"] == "orbit-personal-v1"
    assert data["profile"]["email"] == USER and data["profile"]["name"] == "Camila Oliveira"
    assert data["workspace"]["state"]["chats"][0]["messages"][0]["content"] == PROMPT
    assert data["files"][0]["name"] == "teste.txt"
    assert set(data["files"][0]) == {"id", "name", "mime", "size", "created"}
    assert data["gatewayUsage"]["attempts"] == 1
    assert set(data["localPreferences"]) == {"appearance", "gateway"}
    assert len(data["sessions"]) == 1 and data["sessions"][0]["current"]
    assert data["events"][0]["action"] == "account.exported"
    cookie = next(c for c in page.context.cookies() if c["name"] == "orbit_session")
    assert cookie["httpOnly"] and cookie["sameSite"] == "Lax"
    assert all(s not in raw for s in (cookie["value"], PASSWORD, UPDATED, "password_hash", "scrypt1:"))


def change_password(page, other):
    login(other)
    click(page, "Segurança")
    capture(page, "seguranca")
    page.locator("#currentPassword").fill(PASSWORD)
    page.locator("#password").fill(UPDATED)
    click(page, "Alterar senha")
    page.get_by_text("Senha atualizada. Entre novamente.").wait_for()
    assert me(page) is None
    revoked(other)
    login(page, denied=True)
    login(page, UPDATED)


def delete_account(page, other):
    login(other, UPDATED)
    uid = me(page)["id"]
    page.evaluate("""id => {
        localStorage.setItem('orbit-gateway-v13:' + id, '{}')
        localStorage.setItem('orbit-appearance-v1:' + id, '{}')
        localStorage.setItem('orbit-gateway-v13:outra-conta', 'preservar')
    }""", uid)
    page.set_viewport_size({"width": 390, "height": 844})
    profile(page)
    for tab in ("Perfil", "Segurança", "Sessões", "Dados"):
        click(page, tab)
        if tab == "Sessões":
            expect(page.locator(".account-sessions > ul > li")).to_have_count(2)
        capture(page, "mobile-" + tab.lower().replace("ç", "c").replace("õ", "o"))
    click(page, "Excluir minha conta")
    capture(page, "mobile-exclusao")
    page.set_viewport_size({"width": 320, "height": 568})
    capture(page, "mobile-exclusao-320")
    click(page, "Cancelar exclusão")
    expect(page.locator("#confirmation")).to_have_count(0)
    click(page, "Excluir minha conta")
    page.locator("#confirmation").fill("excluir")
    page.locator("#currentPassword").fill(UPDATED)
    click(page, "Excluir definitivamente")
    assert page.locator("#confirmation").evaluate("el => el.validity.patternMismatch")
    assert me(page)["id"] == uid
    page.locator("#confirmation").fill("EXCLUIR")
    click(page, "Excluir definitivamente")
    page.locator(".auth-page").wait_for()
    revoked(other)
    assert page.evaluate("""id => !localStorage.getItem('orbit-gateway-v13:' + id) &&
        !localStorage.getItem('orbit-appearance-v1:' + id) &&
        localStorage.getItem('orbit-gateway-v13:outra-conta') === 'preservar'""", uid)
    login(page, UPDATED, denied=True)


def owner_account(page, mail):
    register(page, mail, OWNER, "Administração")
    click(page, "Esqueci minha senha")
    page.locator("#email").fill(OWNER)
    click(page, "Enviar link")
    page.get_by_role("heading", name="Confira seu e-mail").wait_for()
    open_link(page, mail, OWNER, "reset")
    page.locator("#password").fill(UPDATED)
    click(page, "Salvar nova senha")
    page.get_by_text("Senha alterada. Entre com a nova senha.").wait_for()
    login(page, email=OWNER, denied=True)
    login(page, UPDATED, OWNER)
    profile(page)
    click(page, "Dados")
    expect(page.get_by_role("button", name="Excluir minha conta")).to_have_count(0)
    page.get_by_text("transfira antes a administração", exact=False).wait_for()
    click(page, "Sair da conta")
    page.locator(".auth-page").wait_for()
    assert me(page) is None


def run(browser, origin, mail):
    errors = []

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            route.continue_()
        else:
            errors.append("Acesso externo bloqueado")
            route.abort()

    def new_page():
        context = browser.new_context(
            base_url=origin, viewport={"width": 1440, "height": 900}, locale="pt-BR",
            reduced_motion="reduce", service_workers="block",
        )
        context.set_default_timeout(10000)
        context.on("weberror", lambda error: errors.append(str(error.error)))
        context.route("**/*", local_only)
        return context.new_page()

    page, other = new_page(), new_page()
    register(page, mail, USER, "Camila")
    capture(page, "login")
    login(page)
    edit_profile(page)
    print("OK cadastro, confirmação, login, nome, foto e remoção")
    sessions(page, other)
    print("OK sessões em contextos isolados, revogação individual e em lote, atividade")
    pending_history(page)
    print("OK cancelamento com histórico pendente, cópia local e sincronização")
    export_data(page)
    print("OK recusa de senha incorreta e conferência do JSON baixado")
    change_password(page, other)
    print("OK troca de senha com encerramento de todas as sessões")
    delete_account(page, other)
    print("OK exclusão no celular, revogação, limpeza local por conta e recusa de novo login")
    owner_account(other, mail)
    assert not errors, errors
    print("OK recuperação de senha, proteção da conta principal, saída e isolamento de rede")


def main():
    mail = Queue()

    def read_fixture(stream):
        for line in stream:
            mail.put(line)

    with Popen(["node", HERE / "fixture.mjs"], stdout=PIPE, text=True, encoding="utf-8") as server:
        try:
            Thread(target=read_fixture, args=(server.stdout,), daemon=True).start()
            origin = json.loads(mail.get(timeout=10))["origin"]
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
