"""Prueba local del panel con Chromium. Todas las respuestas y escrituras son simuladas."""
import datetime
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

stock = json.loads(Path('stock.json').read_text())
date = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-3)))
stock['actualizado'] = date.strftime('%Y-%m-%dT%H:%M:%S')
dates = next(i for i in stock['items'] if i['articulo']=='5028')
dates.update(disponible='si', cantidad=0.6)
# Casos controlados de venta por unidad. La simulación no escribe archivos.
for fila in stock['items']:
    q = {'2387':2, '1014':1, '2265':0, '1007':-1, '1908':1}.get(fila['articulo'])
    if q is not None:
        fila.update(cantidad=q,disponible='si' if q>0 else 'no')
errors = []

def route(r):
    u = urlsplit(r.request.url)
    if r.request.method != 'GET':
        errors.append('escritura inesperada')
        return r.abort()
    if u.hostname == 'api.github.com' and u.path.endswith('/paladeartienda-test'):
        return r.fulfill(json={'permissions':{'push':True}})
    if u.hostname != 'localhost':
        return r.abort()
    f = u.path.strip('/')
    if f == 'stock.json':
        return r.fulfill(json=stock) if stock else r.fulfill(status=503)
    if f == 'catalogo-panel.json':
        # La ficha real puede estar oculta. El caso de 600 g parte de una ficha publicada.
        panel = json.loads(Path(f).read_text())
        panel['fichas']['5028']['oculto'] = False
        for id in ['2387','1014','2265','1007','1908']:
            panel['fichas'][id]['oculto'] = id=='1908'
        return r.fulfill(json=panel)
    if f in ('admin.html','alertas-stock.js','precios-min.csv','info-min.csv','pendientes.json'):
        return r.fulfill(path=f)
    return r.abort()

with sync_playwright() as w:
    browser = w.chromium.launch(executable_path=os.getenv('CHROME'))
    p = browser.new_page(viewport={'width':390,'height':840})
    p.set_default_timeout(4000)
    p.on('pageerror',lambda e: (errors.append(str(e)),print(e.stack[:200])))
    p.route('**/*',route)
    p.goto('http://localhost/admin.html')
    p.fill('#inpToken','simulacion-local')
    p.click('#btnEntrar')
    p.wait_for_selector('#stockLista article',state='attached')
    assert p.locator('#vistaHacer #hacerLista #stockPanel.ha-grupo').count()==1
    assert 'en negativo' in p.inner_text('#stockResumen')
    assert p.evaluate('Number(tabHacerN.textContent)===porHacer().total')
    assert p.locator('#hacerLista .ha-grupo').first.get_attribute('id')=='stockPanel'
    assert p.locator('#stockLista details').count()==4
    assert p.evaluate("""()=>{const g=porHacer();const all=Object.values(g).filter(Array.isArray).flat().map(p=>p.id);return g.total===new Set([...all,...pendientesStock]).size}""")
    p.click('#tabProductos')
    assert not p.is_visible('#stockPanel')
    p.click('#tabHacer')
    p.click('#stockPanel > details > summary')
    print(p.locator('#stockLista summary').all_text_contents())
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    ev = p.evaluate
    ev('window.simulados=[];guardarOVolver=async(_,msg)=>simulados.push(msg);void 0')
    def abrir(i):
        el = p.locator(f'#stockLista [data-grupo="{i}"]')
        if not el.evaluate('e=>e.open'):
            el.locator('summary').click()
    # Comprobar la clasificación contra las fichas, sin inferirla del nombre.
    fichas = json.loads(Path('catalogo-panel.json').read_text())['fichas']
    envasados = {i['articulo'] for i in stock['items'] if fichas[i['articulo']].get('cantidades')=='1 UNIDAD'}
    def ids(selector):
        return set(ev("s=>Array.from(document.querySelectorAll(s),e=>e.dataset.id)",selector))
    assert not ids('#stockLista [data-grupo="2"] article') & envasados
    assert not {'2387','1014'} & ids('#stockLista article')
    assert '2265' in ids('#stockLista [data-grupo="1"] article')
    assert '1007' in ids('#stockLista [data-grupo="0"] article')
    assert '1908' in ids('#stockLista [data-grupo="3"] article')
    p.fill('#stockBuscar','Entrenuts')
    label=p.locator('#stockLista [data-id="2265"]').inner_text()
    assert all(t in label for t in ['Entrenuts','200cc','Stock 0 unidades'])
    p.fill('#stockBuscar','')
    p.check('#stockVerEnvasados')
    assert ids('#stockLista article')==envasados
    assert not p.locator('#stockLista button').count()
    assert 'Stock 2 unidades' in p.locator('#stockLista [data-id="2387"]').inner_text()
    assert 'Stock 1 unidad' in p.locator('#stockLista [data-id="1014"]').inner_text()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    print(len(envasados),'envasados y',len(stock['items'])-len(envasados),'a granel')
    p.uncheck('#stockVerEnvasados')
    abrir(2)
    item=p.locator('#stockLista [data-id="5028"]')
    assert '600 g' in item.inner_text()
    p.fill('#stockBuscar','dátiles')
    assert item.count() == 1
    p.fill('#stockBuscar','5028')
    assert p.locator('#stockLista article').count() == 1
    p.fill('#stockBuscar','')
    p.fill('#stockKg','0.5')
    p.locator('#stockKg').blur()
    assert item.count() == 0
    p.fill('#stockKg','1')
    p.locator('#stockKg').blur()
    item.get_by_text('Dejar así').click()
    abrir(4)
    item.get_by_text('Revisar otra vez').click()
    accion=item.locator('.stockAccion')
    p.once('dialog',lambda d:d.dismiss())
    accion.click() # cancelar
    assert ev('simulados.length') == 0
    p.on('dialog',lambda d:d.accept())
    accion.click()
    assert ev('simulados.length') == 1
    assert ev("PRODUCTOS.find(x=>x.id==='5028').oculto")
    dates['cantidad']=4
    p.click('#stockRefresh')
    p.wait_for_selector('[data-grupo="3"] [data-id="5028"]',state='attached')
    abrir(3)
    accion.click()
    assert ev('simulados.length') == 2
    assert not ev("PRODUCTOS.find(x=>x.id==='5028').oculto")
    stock=None
    p.click('#stockRefresh')
    p.wait_for_function("document.querySelector('#stockFecha').textContent.includes('Falló')")
    assert p.locator('.stockAccion').first.is_disabled()
    assert not errors, errors
    print('OK')
    browser.close()
