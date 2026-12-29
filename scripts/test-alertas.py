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
    q = {'2387':2, '1014':1, '2265':0, '1007':-1, '1908':1, '2346':0,'1068':-1,'2205':2}.get(fila['articulo'])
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
    if u.hostname == 'api.github.com' and u.path == '/repos/paladear/paladeartienda-test/contents/stock.json':
        return r.fulfill(json=stock)
    if u.hostname != 'localhost':
        return r.abort()
    f = u.path.strip('/')
    if f == 'stock.json':
        return r.fulfill(json=stock) if stock else r.fulfill(status=503)
    if f == 'catalogo-panel.json':
        # La ficha real puede estar oculta. El caso de 600 g parte de una ficha publicada.
        panel = json.loads(Path(f).read_text())
        panel['fichas']['5028']['oculto'] = False
        for id in ['2387','1014','2265','1007','1908','2346','1068','2205']:
            panel['fichas'][id]['oculto'] = id in ('1908','2205')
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
    assert not ids('#stockLista article') & envasados
    assert '2346' in ids('#stockLista [data-grupo="1"] article')
    assert '1068' in ids('#stockLista [data-grupo="0"] article')
    assert '2205' in ids('#stockLista [data-grupo="3"] article')
    p.check('#stockVerEnvasados')
    p.fill('#stockBuscar','Entrenuts')
    label=p.locator('#stockLista [data-id="2265"]').inner_text()
    assert 'Oculto por falta de stock' in label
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
    p.once('dialog',lambda d:d.accept())
    accion.click()
    p.wait_for_function('simulados.length===1')
    assert ev("PRODUCTOS.find(x=>x.id==='5028').oculto")
    dates['cantidad']=4
    p.click('#stockRefresh')
    p.wait_for_selector('[data-grupo="3"] [data-id="5028"]',state='attached')
    abrir(3)
    p.once('dialog',lambda d:d.accept())
    accion.click()
    p.wait_for_function('simulados.length===2')
    assert not ev("PRODUCTOS.find(x=>x.id==='5028').oculto")
    # El catálogo y el PUT se simulan en el navegador. La ruta de red rechaza escrituras.
    ev("""async()=>{
      window.lotes=[]
      window.baseSimulada=JSON.stringify({tienda:'min',fichas:FICHAS_FB,otro:'intacto'})
      window.version=await shaDeGit(new TextEncoder().encode(baseSimulada))
      SHA_CACHE[REPO+':'+ARCHIVO_FICHAS]=version
      leerCatalogo=async()=>({texto:baseSimulada,sha:version})
      gh=async(ruta,opts,repo)=>{
        if (opts.method!=='PUT'||repo!==REPO||ruta!=='/contents/catalogo-panel.json') throw Error('Destino incorrecto')
        const body=JSON.parse(opts.body)
        if (body.sha!==version) throw Error('Versión incorrecta')
        const bytes=Uint8Array.from(atob(body.content),c=>c.charCodeAt(0))
        lotes.push(JSON.parse(new TextDecoder().decode(bytes)))
        if (window.conflicto) throw Object.assign(Error('conflicto'),{status:409})
        return {content:{sha:await shaDeGit(bytes)}}
      }
    }""")
    assert not p.locator('#stockLista input:checked').count()
    assert not p.locator('[data-grupo="3"] input').count()
    def marcar(id):
        p.fill('#stockBuscar',id)
        p.check(f'#stockLista [data-id="{id}"] input')
    dates.update(cantidad=0.6)
    p.click('#stockRefresh')
    p.wait_for_selector('[data-id="5028"] input[type=checkbox]',state='attached')
    marcar('2346')
    marcar('5028')
    lote=p.locator('#stockSacar')
    assert lote.inner_text()=='Sacar del catálogo (2)'
    assert ev('document.documentElement.scrollWidth<=innerWidth')
    p.once('dialog',lambda d:d.dismiss())
    lote.click()
    assert ev('lotes.length')==0
    p.once('dialog',lambda d:d.accept())
    stock['actualizado']=(date-datetime.timedelta(minutes=16)).strftime('%Y-%m-%dT%H:%M:%S')
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('consultar el stock')")
    assert ev('lotes.length')==0 and not lote.is_disabled()
    stock['actualizado']=date.strftime('%Y-%m-%dT%H:%M:%S')
    p.once('dialog',lambda d:d.accept())
    dates.update(cantidad=5)
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('Cambió')")
    assert ev('lotes.length')==0
    assert lote.inner_text()=='Sacar del catálogo (1)'
    dates.update(cantidad=0.6)
    p.click('#stockRefresh')
    marcar('5028')
    ev('window.conflicto=true')
    p.once('dialog',lambda d:d.accept())
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('Conflicto')")
    assert ev("lotes.length===1 && !FICHAS_FB['5028'].oculto && !FICHAS_FB['2346'].oculto")
    ev('window.conflicto=false')
    p.once('dialog',lambda d:d.accept())
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('Se sacaron')")
    assert ev("""()=>{
      const antes=JSON.parse(baseSimulada), despues=lotes[1]
      const ids=Object.keys(antes.fichas).filter(k=>JSON.stringify(antes.fichas[k])!==JSON.stringify(despues.fichas[k]))
      return lotes.length===2 && ids.sort().join()==='2346,5028' && despues.otro==='intacto' &&
        ids.every(k=>despues.fichas[k].oculto && FICHAS_FB[k].oculto)
    }""")
    assert lote.is_disabled()
    print('Lote OK')
    p.fill('#stockBuscar','')
    # Reproducir 40 seleccionados cuando la lectura anterior supera 45 minutos.
    p.fill('#stockBuscar','')
    p.fill('#stockKg','1000')
    p.locator('#stockKg').blur()
    p.locator('[data-grupo="2"]').evaluate('el=>el.open=true')
    ev("""()=>{const real=Date.now;window.reloj=real;Date.now=()=>real()+3600000; pintarHacer()}""")
    assert 'sin actualizar' in p.inner_text('#stockResumen')
    checks=p.locator('[data-grupo="2"] input[type=checkbox]')
    assert checks.count()>=40
    checks.evaluate_all('els=>els.slice(0,40).forEach(el=>el.click())')
    assert lote.inner_text()=='Sacar del catálogo (40)' and lote.is_enabled()
    ev("window.version=SHA_CACHE[REPO+':'+ARCHIVO_FICHAS];window.baseSimulada=JSON.stringify(lotes[1])")
    p.once('dialog',lambda d:d.accept())
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('lectura reciente')")
    assert ev('lotes.length')==2 and lote.is_enabled()
    assert lote.inner_text()=='Sacar del catálogo (40)'
    stock['actualizado']=(date+datetime.timedelta(minutes=37)).strftime('%Y-%m-%dT%H:%M:%S')
    p.once('dialog',lambda d:d.accept())
    lote.click()
    p.wait_for_function("stockResultado.textContent.includes('40 productos')")
    assert ev("""()=>lotes.length===3 && Object.keys(lotes[2].fichas).filter(k=>
      lotes[2].fichas[k].oculto && !lotes[1].fichas[k].oculto).length===40""")
    print('40 granel OK a los 23 minutos')
    stock=None
    p.click('#stockRefresh')
    p.wait_for_function("document.querySelector('#stockFecha').textContent.includes('Falló')")
    assert not p.locator('#stockLista input[type=checkbox]').first.is_disabled()
    assert not errors, errors
    print('OK')
    browser.close()
