// Alertas de la tienda minorista. La única escritura al catálogo pasa por el interruptor existente.
(() => {
  const panel = $('stockPanel'), lista = $('stockLista')
  const grupos = ['En negativo', 'Sin stock', 'Stock bajo a granel', 'Fuera del catálogo con stock', 'Revisados']
  const clave = 'alertas-stock:' + REPO
  let opciones = {kg:1, vistos:{}}
  try {
    const guardado = JSON.parse(localStorage.getItem(clave))
    if (guardado?.vistos && Number.isFinite(guardado.kg) && guardado.kg>=0) opciones = {kg:guardado.kg, vistos:guardado.vistos}
  } catch {}
  function guardar() {
    try { localStorage.setItem(clave, JSON.stringify(opciones)) } catch {}
  }
  let datos = new Map(), fecha = 0, error = false, cargando = false, guardando = false
  const activo = () => TIENDA === 'min' && PRODUCTOS.length && PUBLICADO[REPO]
  const viejo = () => Date.now() - fecha > 15 * 60000

  function detalle(p) {
    const campos = [p.marca, p.envase].filter(Boolean)
    if (!vaSuelto(p) && !p.envase) campos.push('Presentación sin cargar')
    return campos.join(' · ')
  }
  function existencia(q,peso) {
    if (!Number.isFinite(q)) return 'Sin dato de stock'
    const numero = q.toLocaleString('es-AR',{maximumFractionDigits:12})
    if (!peso) {
      if (!Number.isInteger(q)) return numero+' · Revisar unidad en E-Pyme'
      return numero+(Math.abs(q)===1?' unidad':' unidades')
    }
    return Math.abs(q)<1 && q!==0
      ? (q*1000).toLocaleString('es-AR',{maximumFractionDigits:6})+' g'
      : numero+' kg'
  }
  function filaProducto(p,cantidad) {
    const row = document.createElement('article')
    row.dataset.id=p.id
    const info=detalle(p)
    row.innerHTML='<div><strong>'+esc(p.nombre)+'</strong>'+
      (info?'<small>'+esc(info)+'</small>':'')+
      '<small>#'+esc(p.id)+' · '+(vaSuelto(p)?'Granel':'Envasado')+' · <b>Stock '+esc(cantidad)+'</b></small></div>'
    return row
  }
  function clasificar(p) {
    const fila = datos.get(String(p.id))
    if (!fila || p.salioDeLista || p.malRubro || p.sinPrecio || !(p.p1 > 0)) return
    const q = fila.cantidad
    if (!Number.isFinite(q) || fila.disponible !== (q > 0 ? 'si' : 'no')) return
    const fuera = p.oculto === true
    if (fuera ? q <= 0 : !resuelto(p)) return
    const peso = vaSuelto(p)
    if (!fuera && q>0 && (!peso || q>opciones.kg)) return
    const tipo = fuera ? 3 : q < 0 ? 0 : q === 0 ? 1 : 2
    const estado = [tipo,q,peso].join('/')
    const cantidad = existencia(q,peso)
    return {p,q,estado,cantidad,tipo,grupo:opciones.vistos[p.id]===estado ? 4 : tipo}
  }

  function pintarPanel(desdeHacer=false) {
    panel.hidden = !activo()
    if (panel.hidden) return
    const filas = PRODUCTOS.map(clasificar).filter(Boolean).sort((a,b)=>a.q-b.q)
    const pendientes = filas.filter(x=>x.grupo!==4)
    const ids = pendientes.map(x=>x.p.id)
    const cambio = String(ids)!==String(window.pendientesStock)
    window.pendientesStock = ids
    $('stockTotal').textContent = fecha ? ids.length : '…'
    const resumen = grupos.slice(0,4).map((nombre,i)=>{
      const n = pendientes.filter(x=>x.tipo===i).length
      return n ? n+' '+nombre.toLowerCase() : ''
    }).filter(Boolean)
    $('stockResumen').textContent = !fecha ? (error?'No se pudo leer el stock':'Consultando E-Pyme…') :
      (viejo() || error ? 'Datos sin actualizar · ' : '') + (resumen.join(' · ') || 'Stock revisado')
    const hora = fecha ? new Date(fecha).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires', hour12:false}) : ''
    $('stockFecha').textContent = (hora ? 'E-Pyme · '+hora+' (Argentina). ' : '') +
      (error ? 'Falló la actualización. ' : '') +
      (!fecha ? (error?'Sin datos para revisar.':'Consultando…') : viejo() || error ?
        'Última lectura disponible. Actualizá antes de cambiar el catálogo.' :
        'Vos decidís qué publicar. «Dejar así» guarda la decisión en este navegador hasta que cambie la cantidad.')
    $('stockRefresh').disabled = cargando || guardando
    const normalizar = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    const buscar = normalizar($('stockBuscar').value.trim())
    const abiertos = new Set([...lista.querySelectorAll('details[open]')].map(el=>el.dataset.grupo))
    lista.replaceChildren()
    const coincide = p => normalizar([p.id,p.nombre,p.marca,p.envase].join(' ')).includes(buscar)
    if ($('stockVerEnvasados').checked) {
      const productos = PRODUCTOS.filter(p=>!p.salioDeLista && datos.has(String(p.id)) && !vaSuelto(p) && coincide(p))
      lista.innerHTML='<p>Envasados · '+productos.length+' · Solo consulta</p>'
      for (const p of productos) {
        lista.append(filaProducto(p,existencia(datos.get(String(p.id)).cantidad,false)))
      }
    } else grupos.forEach((titulo,i)=>{
      const items = filas.filter(x=>x.grupo===i && coincide(x.p))
      if (!items.length) return
      const seccion = document.createElement('details')
      seccion.dataset.grupo = i
      seccion.open = !!buscar || abiertos.has(String(i))
      if (i<2) seccion.dataset.riesgo = ''
      seccion.innerHTML = '<summary>'+titulo+' · '+items.length+'</summary>'
      for (const item of items) {
        const {p,tipo,estado,cantidad} = item
        const accion = tipo===3 ? 'Volver a publicar' : 'Sacar del catálogo'
        const row = filaProducto(p,cantidad)
        if (i===4) row.querySelector('div').append(grupos[tipo])
        function boton(txt,fn,principal=false) {
          const b = document.createElement('button')
          b.type = 'button'
          b.textContent = txt
          b.onclick = fn
          b.disabled = guardando || (principal && (viejo() || error))
          if (principal) b.className = 'stockAccion'
          row.append(b)
        }
        if (i!==4) boton(accion,async()=>{
          if (guardando || !activo() || !PRODUCTOS.includes(p) || clasificar(p)?.estado!==estado || viejo() || error) return pintarPanel()
          if (!confirm('¿'+accion+'?\n'+[p.nombre,detalle(p),'Stock '+cantidad].filter(Boolean).join(' · ')+'\nSe actualizará la tienda minorista.')) return
          guardando = true
          pintarPanel()
          try {
            await volverAlCatalogo(p.id)
            // Si acaba de salir por stock bajo, no ofrecer reponer la misma cantidad.
            const nueva = clasificar(p)
            if (nueva && nueva.tipo!==tipo && nueva.q===item.q) opciones.vistos[p.id]=nueva.estado
            else if (!nueva) delete opciones.vistos[p.id]
            guardar()
          } finally { guardando=false; pintarPanel() }
        },true)
        boton(i===4?'Revisar otra vez':'Dejar así',()=>{
          if (i===4) delete opciones.vistos[p.id]
          else opciones.vistos[p.id]=estado
          guardar()
          pintarPanel()
        })
        seccion.append(row)
      }
      lista.append(seccion)
    })
    if (cambio && !desdeHacer) pintarHacer()
    if (fecha && !lista.children.length) lista.innerHTML=buscar?'<p>No hay coincidencias.</p>':'<p>Sin alertas de stock.</p>'
  }

  async function actualizar() {
    if (!activo() || cargando || guardando) return
    cargando=true
    $('stockRefresh').disabled=true
    try {
      const r=await fetch('stock.json?t='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(8000)})
      if (!r.ok) throw Error()
      const j=await r.json(), t=Date.parse(j.actualizado+'-03:00')
      if (j.unidad!=='tienda minorista' || !Number.isFinite(t) || t<fecha || t>Date.now()+60000 ||
          !Array.isArray(j.items) || !j.items.length || j.items.length!==j.cantidad_articulos) throw Error()
      const mapa=new Map()
      for (const fila of j.items) {
        const id=String(fila.articulo)
        if (!/^\d+$/.test(id) || mapa.has(id)) throw Error()
        mapa.set(id,fila)
      }
      if (fecha && Date.now()-t>15*60000 && t!==fecha) throw Error()
      for (const [id,estado] of Object.entries(opciones.vistos)) {
        const cantidad=mapa.get(id)?.cantidad
        if (Number.isFinite(cantidad) && cantidad!==Number(estado.split('/')[1])) delete opciones.vistos[id]
      }
      guardar()
      datos=mapa
      fecha=t
      error=false
    } catch { error=true }
    finally { cargando=false; pintarPanel() }
  }
  const limite=$('stockKg')
  limite.value=opciones.kg
  limite.onchange=()=>{
    if (!limite.checkValidity() || limite.value==='') { limite.value=opciones.kg; return }
    opciones.kg=limite.valueAsNumber
    guardar()
    pintarPanel()
  }
  $('stockVerEnvasados').onchange=()=>{ lista.scrollTop=0; pintarPanel() }
  $('stockBuscar').oninput=pintarPanel
  $('stockRefresh').onclick=actualizar
  window.addEventListener('focus',actualizar)
  setInterval(actualizar,180000)
  window.addEventListener('catalogo-minorista',()=>{
    pintarPanel(true)
    if (!fecha) actualizar()
  })
  pintarPanel()
  actualizar()
})()
