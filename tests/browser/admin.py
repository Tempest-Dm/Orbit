"""Teste do Admin Center no Chromium. Veja docs/ADMIN.md para executar."""

import json
import os
import shutil
from pathlib import Path
from subprocess import PIPE, Popen

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
OUTPUT = os.environ.get("ORBIT_TEST_SHOTS")
MANAGE = "Gerenciar luisa@example.org"


def open_account(browser, test, name, width, errors):
    origin = test["origin"]
    mobile = width <= 760
    context = browser.new_context(
        base_url=origin, locale="pt-BR", reduced_motion="reduce", service_workers="block",
        viewport={"width": width, "height": 844 if mobile else 960},
        is_mobile=mobile, has_touch=mobile,
    )
    context.set_default_timeout(10000)
    context.add_cookies([{
        "name": "orbit_session", "url": origin, "value": test["cookies"][name], "httpOnly": True,
    }])

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            route.continue_()
        else:
            errors.append("Acesso externo bloqueado")
            route.abort()

    context.route("**/*", local_only)
    context.on("weberror", lambda error: errors.append(str(error.error)))
    page = context.new_page()
    page.goto("/")
    page.locator(".sidebar").wait_for(state="attached")
    if mobile:
        button(page, "Abrir menu").click()
    return page


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def checked_capture(page, name):
    page.evaluate("document.fonts.ready")
    overflow = page.locator("dialog, .orbit-admin, .orbit-admin *").evaluate_all("""
        elements => elements.filter(e => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1
            && e.tagName !== 'INPUT').map(e => [e.tagName, e.className, e.scrollWidth, e.clientWidth])
    """)
    assert not overflow, (name, overflow)
    if OUTPUT:
        page.mouse.move(1, 1)
        file = f"admin-{page.viewport_size['width']}-{name}.png"
        page.screenshot(path=Path(OUTPUT) / file, animations="disabled")


def key(page, *keys):
    for k in keys:
        page.keyboard.press(k)


def check_focus(page, element):
    if isinstance(element, str):
        element = button(page, element)
    expect(element).to_be_focused()


def select(page, term="", filt="all", n=1):
    field = page.locator(".admin-search input")
    field.fill(term)
    page.locator(".admin-search select").select_option(filt)
    with page.expect_response("**/api/admin/users") as r:
        field.press("Enter")
    assert r.value.ok and r.value.json()["total"] == n, (term, filt, r.value.json()["total"])
    expect(page.locator(".admin-member")).to_have_count(min(20, n))


def save(page):
    check_focus(page, "Cancelar")
    key(page, "Tab")
    check_focus(page, "Confirmar alteração")
    with page.expect_response("**/api/admin/update") as r:
        key(page, "Enter")
    assert r.value.ok, r.value.status
    page.locator(".admin-member").first.wait_for()
    page.get_by_text("Alteração salva e registrada na auditoria.").wait_for()


def api(context, test, name, path, data=None):
    request = context.request
    url = test["origin"] + "/api/" + path
    headers = {"X-Orbit-User": test["ids"][name], "Origin": test["origin"], "Content-Type": "application/json"}
    return request.get(url, headers=headers) if data is None else request.post(url, headers=headers, data=data)


def keyboard_and_limits(page):
    button(page, "Admin Center").click()
    page.locator(".admin-insight").wait_for()
    check_focus(page, "Fechar")
    expect(page.locator(".metric-card strong")).to_have_text(["24", "10", "1", "1"])
    expect(page.locator(".admin-provider")).to_have_count(3)
    expect(page.locator(".admin-provider").first).to_contain_text("1 falha")
    expect(page.locator(".admin-provider").first).not_to_contain_text("1 falhas")
    checked_capture(page, "resumo")
    key(page, "Tab", "Tab")
    check_focus(page, "Usuários")
    key(page, "Enter")
    expect(page.locator(".admin-member")).to_have_count(20)
    expect(page.locator(".admin-member").first).to_contain_text("Somente leitura")
    expect(page.locator(".admin-member").nth(4)).to_contain_text("Somente leitura")
    checked_capture(page, "usuarios")
    key(page, "Tab", "Tab", "Tab")
    check_focus(page, page.locator(".admin-search input"))
    page.keyboard.type("LUISA")
    key(page, "Enter")
    expect(page.locator(".admin-member")).to_have_count(1)
    expect(page.locator(".admin-member")).to_contain_text("Luísa Moura")
    key(page, "Tab", "Tab", "Tab")
    check_focus(page, MANAGE)
    key(page, "Enter")
    check_focus(page, "Voltar à lista")
    key(page, "Tab")
    daily = page.locator("[name=daily]")
    storage = page.locator("[name=storage]")
    check_focus(page, daily)
    key(page, "Tab")
    check_focus(page, storage)
    key(page, "Tab")
    check_focus(page, "Salvar cotas")
    key(page, "Enter")
    check_focus(page, page.locator(".admin-editor [role=alert]"))
    expect(page.locator(".admin-editor [role=alert]")).to_have_text("Nenhuma cota foi alterada.")
    for f, value in [(daily, "-1"), (daily, "100001"), (daily, "2.5"), (storage, "10241"), (storage, "-1")]:
        f.fill(value)
        assert not f.evaluate("e=>e.checkValidity()")
        f.fill("")
    for action in ["Salvar cotas", "Tornar administrador", "Suspender conta"]:
        daily.fill("35")
        storage.fill("12.5")
        button(page, action).press("Enter")
        check_focus(page, "Cancelar")
        key(page, "Enter")
        check_focus(page, action)
        expect(daily).to_have_value("35")
        expect(storage).to_have_value("12.5")
    button(page, "Voltar à lista").click()
    button(page, MANAGE).click()
    checked_capture(page, "cotas")
    daily.fill("35")
    storage.fill("12.5")
    button(page, "Salvar cotas").click()
    checked_capture(page, "confirmar-cotas")
    save(page)
    expect(page.locator(".admin-member")).to_contain_text("7 / 35 pedidos")
    expect(page.locator(".admin-member")).to_contain_text("224 KiB / 12,5 MiB")
    checked_capture(page, "busca")
    print("OK resumo, busca pelo teclado, validação de limites, foco após cancelar e cotas")


def quotas_and_access(page, user, test):
    daily = page.locator("[name=daily]")
    storage = page.locator("[name=storage]")
    expect(user.locator(".admin-link")).to_have_count(0)
    assert api(user.context, test, "luisa", "admin/summary").status == 403
    assert api(user.context, test, "luisa", "orbit/health", {}).json()["dailyLimit"] == 35
    assert api(user.context, test, "luisa", "files").json()["limit"] == int(12.5 * 1024 ** 2)
    button(page, MANAGE).click()
    daily.fill("0")
    storage.fill("0")
    button(page, "Salvar cotas").click()
    save(page)
    assert api(user.context, test, "luisa", "orbit/health", {}).json()["dailyLimit"] == 0
    info = api(user.context, test, "luisa", "files").json()
    assert info["limit"] == 0 and info["used"] == 224 * 1024 and info["count"] == 1
    upload = {"name": "arquivo.txt", "mime": "text/plain", "data": "SGk="}
    up = api(user.context, test, "luisa", "files/upload", upload)
    assert up.status == 413 and up.json()["code"] == "STORAGE_QUOTA"
    button(page, MANAGE).click()
    daily.fill("")
    storage.fill("")
    button(page, "Salvar cotas").click()
    save(page)
    assert api(user.context, test, "luisa", "orbit/health", {}).json()["dailyLimit"] == 60
    assert api(user.context, test, "luisa", "files").json()["limit"] == 50 * 1024 ** 2
    button(page, MANAGE).click()
    button(page, "Suspender conta").click()
    checked_capture(page, "suspender")
    save(page)
    expect(page.locator(".admin-member .admin-state")).to_have_text("Suspensa")
    checked_capture(page, "suspensa")
    assert api(user.context, test, "luisa", "auth/me").json()["user"] is None
    assert api(user.context, test, "luisa", "workspace").status == 401
    button(page, MANAGE).click()
    expect(button(page, "Tornar administrador")).to_have_count(0)
    button(page, "Reativar conta").click()
    save(page)
    expect(page.locator(".admin-member .admin-state")).to_have_text("Confirmada")
    assert api(user.context, test, "luisa", "auth/me").json()["user"] is None
    user.context.close()
    print("OK efeito das cotas na API da conta, bloqueio de upload, suspensão e reativação")


def search_and_roles(page, admin):
    select(page, "", "all", 24)
    button(page, "Próxima").click()
    expect(page.locator(".admin-member")).to_have_count(4)
    button(page, "Anterior").click()
    expect(page.locator(".admin-member")).to_have_count(20)
    for f, n in [("active", 9), ("verified", 22), ("pending", 1), ("suspended", 1), ("admins", 2)]:
        select(page, "", f, n)
    select(page, "álvaro")
    select(page, "JOAO")
    select(page, "+naoexiste@", "all", 0)
    expect(page.locator(".admin-empty")).to_be_visible()
    select(page, "luisa@EXAMPLE.ORG")
    button(page, MANAGE).click()
    button(page, "Tornar administrador").click()
    save(page)
    expect(page.locator(".admin-member")).to_contain_text("Administrador")
    button(admin, "Admin Center").click()
    button(admin, "Usuários").click()
    expect(admin.locator(".admin-member")).to_have_count(20)
    for name in ["paula", "luisa", "bruno", "livia"]:
        expect(button(admin, "Gerenciar " + name + "@example.org")).to_have_count(0)
    button(admin, "Gerenciar joao@example.org").click()
    expect(button(admin, "Tornar administrador")).to_have_count(0)
    expect(button(admin, "Suspender conta")).to_be_visible()
    button(page, MANAGE).click()
    button(page, "Remover permissão administrativa").click()
    save(page)
    expect(page.locator(".admin-member")).to_contain_text("Usuário")
    button(page, "Auditoria").click()
    expect(page.locator(".admin-event")).to_have_count(7)
    expect(page.locator(".admin-event").first).to_contain_text("Administrador → Usuário")
    expect(page.locator(".admin-event").last).to_contain_text("35 por dia")
    checked_capture(page, "auditoria")
    print("OK paginação, filtros, pesquisa, promoção e remoção, papéis e auditoria")


def concurrent_changes(page, admin):
    daily = page.locator("[name=daily]")
    button(page, "Usuários").click()
    expect(page.locator(".admin-member")).to_have_count(1)
    select(page, "joao")
    button(page, "Gerenciar joao@example.org").click()
    admin.locator("[name=daily]").fill("17")
    button(admin, "Salvar cotas").click()
    save(admin)
    daily.fill("20")
    button(page, "Salvar cotas").click()
    with page.expect_response("**/api/admin/update") as r:
        button(page, "Confirmar alteração").click()
    assert r.value.status == 409
    check_focus(page, page.locator(".admin-editor [role=alert]"))
    button(page, "Voltar à lista").click()
    expect(page.locator(".admin-member")).to_contain_text("0 / 17 pedidos")
    key(page, "Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)
    key(page, "Control+Shift+P")
    sb = page.get_by_role("searchbox", name="Buscar comando")
    sb.fill("admin")
    key(page, "Tab")
    check_focus(page, "Orbit Admin Center")
    key(page, "Enter")
    expect(page.locator(".admin-insight")).to_be_visible()
    key(page, "Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)
    print("OK conflito 409, foco de erro, botão voltar, Esc e Ctrl+Shift+P")


def run(browser, width):
    errors = []
    command = ["node", HERE / "admin_fixture.mjs"]
    with Popen(command, stdout=PIPE, text=True, encoding="utf-8") as server:
        try:
            test = json.loads(server.stdout.readline())
            owner = open_account(browser, test, "paula", width, errors)
            keyboard_and_limits(owner)
            user = open_account(browser, test, "luisa", width, errors)
            quotas_and_access(owner, user, test)
            admin = open_account(browser, test, "bruno", width, errors)
            search_and_roles(owner, admin)
            concurrent_changes(owner, admin)
            admin.context.close()
            owner.context.close()
            assert not errors, errors
        finally:
            server.terminate()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = os.environ.get("ORBIT_CHROMIUM") or shutil.which("chromium")
        browser = pw.chromium.launch(executable_path=chromium)
        try:
            for width in (1440, 390):
                print(f"Admin Center em {width} px")
                run(browser, width)
        finally:
            browser.close()
