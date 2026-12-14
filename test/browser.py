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
    a = page(1366)
    a.set_viewport_size({'width':1366,'height':768})
    assert a.eval_on_selector('#create-form button', 'e=>e.getBoundingClientRect().bottom<=innerHeight')
    a.wait_for_function("document.querySelectorAll('.fan img').length===3 && [...document.querySelectorAll('.fan img')].every(i=>i.naturalWidth>0)")
    assert a.inner_text('#selected-count') == 'Выбрано карт · 287'
    choices = a.locator('input[name="expansions"]:enabled')
    assert choices.count() == 8
    assert a.locator('input[name=expansions]').evaluate_all('xs=>xs.slice(0,4).map(x=>x.value)') == ['Four Souls+ V2','Requiem','Base Game V2','Gold Box V2']
    for option in choices.all():
        option.evaluate('input => input.click()')
    assert a.inner_text('#selected-count') == 'Выбрано карт · 851'
    a.fill('#player-name','Alice')
    a.select_option('#max-players','4')
    a.click('#create-form button[type=submit]')
    a.click('[data-action=toggleBonus]')
    a.wait_for_selector('[data-action=toggleBonus][aria-pressed=true]')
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
    for tab in (a, b):
        assert tab.locator(".player-row .soul-pips > i.pip:visible").count() == 12
        assert tab.locator(".bonus-panel .card").count()==3
    # Eden chooses before the active player's opening effects (Glitch, Restock).
    for _ in range(8):
        if a.locator('[data-action=passPriority]:enabled').count():
            break
        for tab in (a,b):
            buttons=tab.locator('[data-action=choose]:enabled')
            if not buttons.count():
                continue
            old=tab.locator('.choose').element_handle()
            skip=tab.locator('[data-action=choose][data-index="-1"]:enabled')
            if skip.count():
                skip.first.click()
            else:
                buttons.first.click()
            old.wait_for_element_state('hidden')
            break
        else:
            a.wait_for_timeout(250)
    a.click('[data-action=passPriority]')
    b.click('[data-action=passPriority]')
    a.wait_for_selector('[data-action=endTurn]:enabled')
    b.click('[data-home]')
    a.wait_for_selector('.waiting')
    b.click('#resume')
    a.wait_for_selector('.waiting',state='detached')
    b.wait_for_selector('.game-grid')
    b.reload(wait_until='domcontentloaded')
    b.wait_for_selector('.game-grid')
    for w in [320,390,600,768,820,860,1024,1120,1440]:
        b.set_viewport_size({'width':w,'height':850})
        widths = b.evaluate("Array.from(document.querySelectorAll('.room-layout,.game-grid,.center-column')).map(e=>[e.clientWidth,e.scrollWidth])")
        assert len(widths) == 3 and all(scroll <= client+1 for client,scroll in widths), (w,widths)
        assert b.evaluate("document.documentElement.scrollWidth <= innerWidth"), w
    a.click('.hand .card img')
    a.wait_for_function("document.querySelector('.modal img')?.naturalWidth > 0")
    a.keyboard.press('Escape')
    a.wait_for_selector('.modal',state='detached')
    solo=page(390)
    solo.fill('#player-name','Solo')
    solo.click('#create-form button[type=submit]')
    solo.click('[data-action=start]')
    solo.wait_for_selector('.game-grid')
    if solo.locator('[data-action=choose]:enabled').count():
        # Keep the first combat deterministic when Eden can take Bob's Brain.
        eden = solo.locator('.choose .card')
        pick = eden.evaluate_all("cards=>cards.findIndex(c=>!['bobs_brain','restock'].includes(JSON.parse(decodeURIComponent(c.dataset.card)).key))")
        assert pick >= 0
        eden.nth(pick).locator('[data-action=choose]').click()
    solo.click('[data-action=passPriority]:enabled')
    solo.click('[data-action=endTurn]:enabled')
    for label in ('объявляет конец хода','последняя возможность ответить'):
        solo.wait_for_function("label=>document.querySelector('.pending')?.textContent.includes(label)",arg=label)
        previous=solo.locator('.pending').element_handle()
        solo.click('[data-action=passPriority]:enabled')
        previous.wait_for_element_state('hidden')
    # Eden can start with an item that inspects a deck at end of turn.
    solo.wait_for_selector('.choose, .pending')
    for _ in range(6):
        solo.wait_for_selector('.choose, .pending')
        if solo.locator('.pending').count():
            break
        old=solo.locator('.choose').element_handle()
        solo.locator('[data-action=choose]:enabled').first.click()
        old.wait_for_element_state('hidden')
    solo.wait_for_function("document.querySelector('.pending')?.textContent.includes('Добыча')")
    solo.click('[data-action=passPriority]:enabled')
    solo.wait_for_selector('[data-action=attack]:enabled')
    solo.select_option('#target-monster',index=1)
    solo.wait_for_selector('.monster-section .aimed')
    solo.keyboard.press('Escape')
    solo.wait_for_selector('.monster-section .aimed',state='detached')
    solo.locator('[data-action=attack]:enabled').first.click()
    solo.click('[data-action=passPriority]:enabled')
    # Pride chooses a player, then that player selects two cards to discard.
    for _ in range(4):
        solo.wait_for_selector('.choose, .pending')
        if not solo.locator('.choose').count():
            break
        panel=solo.locator('.choose').element_handle()
        solo.locator('.choose [data-action=choose]:enabled').first.click()
        panel.wait_for_element_state('hidden')
    solo.wait_for_selector('.pending',state='visible')
    solo.wait_for_function("document.querySelector('.pending')?.textContent.includes('Бросок атаки')")
    solo.wait_for_selector('.in-combat')
    solo.wait_for_selector('.roll-face')
    assert solo.inner_text('.roll-face').split()[-1]==solo.inner_text('.dice')
    assert solo.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors,errors
    browser.close()
