import os
from playwright.sync_api import sync_playwright

url = os.getenv('BASE_URL','http://127.0.0.1:10000')
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    errors = []
    def page(width):
        tab = browser.new_page(viewport={'width':width,'height':850})
        tab.set_default_timeout(25000)
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.goto(url,wait_until='domcontentloaded')
        return tab
    a = page(1350)
    assert a.inner_text('#selected-count') == 'Выбрано карт · 287'
    choices = a.locator('input[name="expansions"]:enabled')
    assert choices.count() == 8
    for option in choices.all():
        option.evaluate('input => input.click()')
    assert a.inner_text('#selected-count') == 'Выбрано карт · 851'
    a.fill('#player-name','Alice')
    a.select_option('#max-players','4')
    a.click('#create-form button[type=submit]')
    a.click('[data-action=addBot]')
    a.wait_for_selector('[data-action=removeBot]')
    code = a.evaluate("localStorage.getItem('basement-room-id')")
    b = page(390)
    b.on('dialog',lambda dialog:dialog.accept('Bob'))
    b.click('[data-room-id="'+code+'"]')
    b.wait_for_selector('.players-lobby')
    a.select_option('#host-select',index=1)
    b.click('[data-action=start]')
    a.wait_for_selector('.game-grid')
    b.wait_for_selector('.game-grid')
    a.click('[data-action=passPriority]')
    b.click('[data-action=passPriority]')
    a.wait_for_selector('[data-action=endTurn]:enabled')
    b.click('[data-home]')
    a.wait_for_selector('.waiting')
    b.click('#resume')
    a.wait_for_selector('.waiting',state='detached')
    b.reload(wait_until='domcontentloaded')
    b.wait_for_selector('.game-grid')
    for w in [390,768,1024,1440]:
        b.set_viewport_size({'width':w,'height':850})
        widths = b.evaluate("Array.from(document.querySelectorAll('.room-layout,.game-grid,.center-column')).map(e=>[e.clientWidth,e.scrollWidth])")
        assert len(widths) == 3 and all(scroll <= client+1 for client,scroll in widths), (w,widths)
    assert not errors,errors
    browser.close()
