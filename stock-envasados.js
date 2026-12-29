// Lectura de E-Pyme para la tienda minorista. Ninguna escritura en el catálogo.
window.stockEnvasados = (() => {
  const ruta = new URL('stock.json', document.currentScript.src)
  const clave = 'envasados-v1:' + ruta.pathname
  let fecha = 0, faltantes = new Set(), consulta
  try {
    const cache = JSON.parse(localStorage.getItem(clave))
    if (cache && Number.isFinite(cache.fecha) && cache.fecha <= Date.now() &&
        Array.isArray(cache.ids) && cache.ids.every(id => /^\d+$/.test(id))) {
      fecha = cache.fecha
      faltantes = new Set(cache.ids)
    }
  } catch {}

  function aplicar(j) {
    const t = Date.parse(j.actualizado + '-03:00')
    if (!Number.isFinite(t) || t<=fecha || t>Date.now()+60000 ||
        (fecha && Date.now()-t>45*60000) || j.unidad!=='tienda minorista' ||
        !Array.isArray(j.items) || !j.items.length || j.items.length!==j.cantidad_articulos) return
    const siguientes = new Set(faltantes), vistos = new Set()
    let ceros=0
    for (const item of j.items) {
      const id=String(item.articulo), q=item.cantidad
      if (!/^\d+$/.test(id) || vistos.has(id)) return
      vistos.add(id)
      if (item.disponible==='no') ceros++
      if (!Number.isFinite(q)) continue
      if (q<=0 && item.disponible==='no') siguientes.add(id)
      if (q>0 && item.disponible==='si') siguientes.delete(id)
    }
    // Una publicación incompleta o vaciada no reemplaza la última lectura.
    if (ceros!==j.sin_stock || ceros===vistos.size) return
    const cambio=siguientes.size!==faltantes.size || [...siguientes].some(id=>!faltantes.has(id))
    faltantes=siguientes
    fecha=t
    try { localStorage.setItem(clave,JSON.stringify({fecha,ids:[...faltantes]})) } catch {}
    if (cambio) window.dispatchEvent(new Event('stock-envasados'))
  }
  function actualizar() {
    if (consulta) return consulta
    const ctrl=new AbortController()
    const timer=setTimeout(()=>ctrl.abort(),5000)
    consulta=fetch(ruta.href+'?t='+Date.now(),{cache:'no-store',signal:ctrl.signal})
      .then(r=>r.ok?r.json():null)
      .then(j=>{ if (j) aplicar(j) })
      .catch(()=>{}) // Pausa o error de E-Pyme. Se mantiene la última lectura válida.
      .finally(()=>{clearTimeout(timer); consulta=null})
    return consulta
  }
  const falta=id=>faltantes.has(String(id))
  // Solo las tarjetas de envasados llevan este atributo en /p/ y /c/.
  function estaticas() {
    document.querySelectorAll('[data-envasado]').forEach(el=>{
      const agotado=falta(el.dataset.envasado)
      el.style.display=agotado?'none':''
      if (el.classList.contains('product-detail-buy')) el.nextElementSibling.hidden=!agotado
    })
  }
  window.addEventListener('stock-envasados',estaticas)
  estaticas()
  window.addEventListener('focus',actualizar)
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) actualizar() })
  setInterval(actualizar,180000)
  return {falta,actualizar,inicio:actualizar()}
})()
