"""Tienda minorista real con respuestas interceptadas y pedidos bloqueados."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import datetime, json, os, subprocess, tempfile

stock=json.loads(Path('stock.json').read_text())
panel=json.loads(Path('catalogo-panel.json').read_text())
rows={i['articulo']:i for i in stock['items']}
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-3)))
errors=[]
alerts=[]
def set_stock(id,q):
    rows[id].update(cantidad=q, disponible='sin dato' if q is None else 'si' if q>0 else 'no')
def stamp(seconds):
    stock['actualizado']=(now-datetime.timedelta(seconds=seconds)).strftime('%Y-%m-%dT%H:%M:%S')
    stock['cantidad_articulos']=len(stock['items'])
    stock['sin_stock']=sum(i['disponible']=='no' for i in stock['items'])
def route(r):
    u=urlsplit(r.request.url)
    if u.hostname!='localhost' or r.request.method!='GET':return r.abort()
    path=u.path.strip('/') or 'index.html'
    if path=='stock.json':return r.fulfill(json=stock) if stock else r.fulfill(status=503)
    if path.startswith('p/'):return r.fulfill(path=Path(tmp)/path/'index.html')
    if path in ('index.html','stock-envasados.js','catalogo-panel.json','precios-min.csv','pendientes.json','buscador.js','zonas-envio.js'):return r.fulfill(path=path)
    return r.abort()

with sync_playwright() as w, tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node','scripts/generate-product-pages.mjs'],env={**os.environ,'SALIDA':tmp},check=True,stdout=subprocess.DEVNULL)
    browser=w.chromium.launch(executable_path=os.getenv('CHROME'))
    p=browser.new_page(viewport={'width':390,'height':840})
    p.set_default_timeout(5000)
    p.on('dialog',lambda d:(alerts.append(d.message),d.dismiss()))
    p.on('pageerror',lambda e:(errors.append(str(e)),print(e.stack[:180])))
    p.route('**/*',route)
    ev=p.evaluate
    set_stock('2265',2)
    set_stock('2346',-1)
    set_stock('2218',4)
    stamp(100)
    p.goto('http://localhost/?producto=aceite-2265')
    p.wait_for_selector('#productDetailCard_ab')
    prods=ev('JSON.parse(localStorage.paladear_min_v4_unidades).prods')
    byid={str(x[0]):x for x in prods}
    assert '2218' not in byid and '5028' not in byid
    for id,x in byid.items():
        assert x[12]['envasadoStock']==(panel['fichas'][id]['cantidades']=='1 UNIDAD'),id
    print(len(prods),'fichas habilitadas verificadas')
    p.locator('#productDetailCard_ab').click(force=True)
    cart=ev('JSON.parse(localStorage.paladear_cart_v2)')
    assert len(cart)==1
    set_stock('2265',0)
    stamp(90)
    ev("dispatchEvent(new Event('focus'));stockEnvasados.actualizar()")
    assert 'Temporalmente' in p.inner_text('#productDetailCard')
    ev("k=>{addToCart(2265,'productDetailCard');miniQty(k,1);cartQty(k,1);abrirCheckout();coEnviar()}",cart[0]['key'])
    assert len(alerts)==5,alerts
    assert ev('JSON.parse(localStorage.paladear_cart_v2)')==cart
    set_stock('2265',1)
    stamp(3600)
    ev('stockEnvasados.actualizar()')
    assert ev('stockEnvasados.falta(2265)')
    original=stock
    stock=None
    p.reload()
    p.wait_for_selector('#productDetailCard.agotado')
    assert ev('JSON.parse(localStorage.paladear_cart_v2)')==cart
    stock=original
    stock['items'].remove(rows['2265'])
    stamp(80)
    ev('stockEnvasados.actualizar()')
    assert ev('stockEnvasados.falta(2265)')
    stock['items'].append(rows['2265'])
    set_stock('2265',None)
    stamp(70)
    ev('stockEnvasados.actualizar()')
    assert ev('stockEnvasados.falta(2265)')
    set_stock('2265',1)
    stamp(60)
    ev('stockEnvasados.actualizar()')
    p.wait_for_selector('#productDetailCard_ab')
    ev('openProductDetail(2346)')
    assert p.is_visible('#productDetailCard_ab')
    ev("switchTab('minorista')")
    ev("cat=>selectCat(cat)",byid['2265'][1])
    assert p.locator('#mb_2265').count()
    set_stock('2265',-1)
    stamp(50)
    ev('stockEnvasados.actualizar()')
    assert not p.locator('#mb_2265').count()
    for id in ['2265','2346']:
        slug=next(Path(tmp).glob('p/*-'+id)).name
        p.goto('http://localhost/p/'+slug+'/')
        ev('stockEnvasados.inicio')
        assert p.is_visible('#btnAgregar')==(id=='2346')
    assert not errors,errors
    browser.close()
    print('Tienda OK')
