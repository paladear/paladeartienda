// Alertas de la tienda minorista. Los cambios se confirman individualmente o por selección.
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
  // La exportación suele tardar unos 20 minutos. Admitir dos ciclos y 5 minutos de margen.
  const vigencia = 45 * 60000
  const viejo = () => Date.now() - fecha > vigencia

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
    if (!vaSuelto(p)) return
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

  const seleccion = new Map()
  const sacar = $('stockSacar'), aviso = $('stockResultado')
  function elegible(item) {
    return item && vaSuelto(item.p) && item.grupo < 3 && !item.p.oculto && resuelto(item.p) &&
      (item.q <= 0 || (vaSuelto(item.p) && item.q <= opciones.kg))
  }
  function contador() {
    const n = seleccion.size
    $('stockLote').hidden = $('stockVerEnvasados').checked
    $('stockCuenta').textContent = n+' seleccionado'+(n===1?'':'s')
    sacar.textContent = 'Sacar del catálogo ('+n+')'
    sacar.disabled = !n || guardando || cargando
    $('stockLimpiar').disabled = !n || guardando
  }
  $('stockLimpiar').onclick = ()=>{
    seleccion.clear()
    aviso.textContent=''
    pintarPanel()
  }
  function casilla(row,item) {
    const {p,estado}=item
    const input=document.createElement('input')
    input.type='checkbox'
    input.checked=seleccion.has(p.id)
    input.disabled=guardando
    input.setAttribute('aria-label','Seleccionar '+p.nombre+' '+detalle(p)+' #'+p.id)
    input.onchange=()=>{
      if (input.checked) seleccion.set(p.id,estado)
      else seleccion.delete(p.id)
      aviso.textContent=''
      contador()
    }
    row.prepend(input)
  }
  // La copia leída se modifica aparte. Solo se actualiza la pantalla al confirmar
  // GitHub el contenido exacto, y nunca se reintenta con un SHA ajeno.
  async function ocultarLote(items) {
    const claveArchivo=REPO+':'+ARCHIVO_FICHAS
    const base=SHA_CACHE[claveArchivo]
    const actual=await leerCatalogo(REPO)
    if (!base || actual.sha!==base) throw Error('Cambió el catálogo. Recargá el panel antes de continuar.')
    const documento=JSON.parse(actual.texto)
    if (!documento.fichas || (documento.tienda && documento.tienda!=='min')) throw Error('No se pudo verificar el catálogo minorista.')
    await actualizar(true)
    if (error) throw Error('No se pudo consultar el stock de E-Pyme. Conservamos la selección. Volvé a intentar.')
    if (viejo()) throw Error('E-Pyme sigue sin una lectura reciente (más de 45 minutos). No se guardó nada. Volvé a confirmar cuando se actualice.')
    if (!activo() || SHA_CACHE[claveArchivo]!==base) throw Error('No se pudieron validar los datos actuales. Actualizá el panel.')
    for (const {p,estado} of items) {
      const nueva=clasificar(p)
      if (!PRODUCTOS.includes(p) || !elegible(nueva) || nueva.estado!==estado ||
          documento.fichas[p.id]?.oculto || seleccion.get(p.id)!==estado)
        throw Error('Cambió la selección o el stock. Revisá los productos y confirmá de nuevo.')
      const ficha={...documento.fichas[p.id],oculto:true,origen:'panel'}
      if (p.nuevo) ficha.altaOk=false
      documento.fichas[p.id]=ficha
    }
    documento.actualizado=new Date().toISOString()
    const texto=JSON.stringify(documento)
    const esperado=await shaDeGit(new TextEncoder().encode(texto))
    const body=JSON.stringify({branch:'main',sha:base,content:aB64(texto),
      message:'Salen del catálogo minorista: '+items.map(x=>x.p.id).join(', ')})
    const respuesta=await gh('/contents/'+encodeURI(ARCHIVO_FICHAS),{method:'PUT',body},REPO)
    if (!esperado || respuesta?.content?.sha!==esperado) throw Error('Guardado sin confirmar. Recargá antes de reintentar.')
    recordarPublicado(REPO,documento,esperado)
    for (const {p} of items) {
      p.oculto=true
      if (p.nuevo) p.altaOk=false
      FICHAS_FB[p.id]=documento.fichas[p.id]
      const nueva=clasificar(p)
      if (nueva) opciones.vistos[p.id]=nueva.estado
      else delete opciones.vistos[p.id]
    }
    seleccion.clear()
    guardar()
  }
  sacar.onclick=async()=>{
    if (!activo() || sacar.disabled || guardando || !conClave()) return
    const items=PRODUCTOS.filter(p=>seleccion.has(p.id)).map(clasificar)
    if (!items.length || items.length!==seleccion.size ||
        items.some(x=>!elegible(x) || seleccion.get(x.p.id)!==x.estado)) return pintarPanel()
    const nombres=items.map(({p,cantidad})=>['#'+p.id,p.nombre,detalle(p),cantidad].filter(Boolean).join(' · '))
    if (!confirm('¿Sacar del catálogo minorista '+items.length+(items.length===1?' producto':' productos')+'?\n\n'+nombres.join('\n'))) return
    guardando=true
    aviso.textContent='Validando y guardando…'
    $('stockEspera').showModal()
    try {
      await enCola(()=>ocultarLote(items))
      aviso.textContent=items.length===1?'Se sacó 1 producto del catálogo.':'Se sacaron del catálogo '+items.length+' productos.'
    } catch(e) {
      aviso.textContent=e.status===409 || e.status===422 ? 'Conflicto de catálogo. Recargá el panel.' :
        'No se confirmó el guardado. '+(e.message || 'Recargá el panel antes de volver a intentar.')
    } finally {
      guardando=false
      $('stockEspera').close()
      pintarHacer()
      pintar()
    }
  }
  $('stockEspera').oncancel=e=>e.preventDefault()

  function pintarPanel(desdeHacer=false) {
    panel.hidden = !activo()
    if (panel.hidden) { seleccion.clear(); return }
    const filas = PRODUCTOS.map(clasificar).filter(Boolean).sort((a,b)=>a.q-b.q)
    const permitidos=new Map(filas.filter(elegible).map(x=>[x.p.id,x.estado]))
    for (const id of seleccion.keys()) {
      if (permitidos.has(id)) {
        // Mantener la marca si la cantidad cambió y sigue siendo elegible.
        // Durante el guardado se compara además con la cantidad confirmada.
        seleccion.set(id,permitidos.get(id))
      } else if (!error && (!viejo() || opciones.vistos[id])) {
        seleccion.delete(id)
        if (!guardando) aviso.textContent='Se desmarcaron los artículos que ya no cumplen las condiciones.'
      }
    }
    contador()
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
        'Podés marcar granel. Al confirmar se consultará E-Pyme. Para guardar hace falta una lectura de hasta 45 minutos.' :
        'Vos decidís qué publicar. «Dejar así» guarda la decisión en este navegador hasta que cambie la cantidad.')
    $('stockRefresh').disabled = cargando || guardando
    const normalizar = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    const buscar = normalizar($('stockBuscar').value.trim())
    const abiertos = new Set([...lista.querySelectorAll('details[open]')].map(el=>el.dataset.grupo))
    lista.replaceChildren()
    const coincide = p => normalizar([p.id,p.nombre,p.marca,p.envase].join(' ')).includes(buscar)
    if ($('stockVerEnvasados').checked) {
      const productos = PRODUCTOS.filter(p=>!p.salioDeLista && (p.enLista || datos.has(String(p.id))) && !vaSuelto(p) && coincide(p))
      lista.innerHTML='<p>Envasados · '+productos.length+' · Solo consulta</p>'
      for (const p of productos) {
        const registro=datos.get(String(p.id))
        const q=registro?.cantidad
        const fila=filaProducto(p,existencia(q,false))
        const estado=document.createElement('small')
        estado.textContent=p.oculto ? 'Fuera por decisión manual' : !resuelto(p) ? 'Fuera del catálogo' :
          !Number.isFinite(q) || registro.disponible!==(q>0?'si':'no') ? 'Sin dato confirmado' :
          (q>0?'Habilitado':'Oculto por falta de stock')+' · Automático'+(viejo()||error?' (última lectura)':'')
        fila.firstChild.append(estado)
        lista.append(fila)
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
        if (elegible(item)) casilla(row,item)
        if (i===4) row.querySelector('div').append(grupos[tipo])
        function boton(txt,fn,principal=false) {
          const b = document.createElement('button')
          b.type = 'button'
          b.textContent = txt
          b.onclick = fn
          b.disabled = guardando || (principal && cargando)
          if (principal) b.className = 'stockAccion'
          row.append(b)
        }
        if (i!==4) boton(accion,async()=>{
          if (guardando || !activo() || !PRODUCTOS.includes(p) || clasificar(p)?.estado!==estado || cargando) return pintarPanel()
          if (!confirm('¿'+accion+'?\n'+[p.nombre,detalle(p),'Stock '+cantidad].filter(Boolean).join(' · ')+'\nSe actualizará la tienda minorista.')) return
          guardando = true
          pintarPanel()
          try {
            await actualizar(true)
            if (error || viejo() || !activo() || !PRODUCTOS.includes(p) || clasificar(p)?.estado!==estado) {
              aviso.textContent=error?'No se pudo consultar E-Pyme. No se guardó nada.':viejo()?
                'La lectura supera los 45 minutos. No se guardó nada.':'Cambió el stock. Revisá la cantidad antes de confirmar.'
              return
            }
            aviso.textContent=''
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

  async function actualizar(lote=false) {
    if (!activo() || cargando || (guardando && lote!==true)) return
    cargando=true
    contador()
    $('stockRefresh').disabled=true
    try {
      const r=lote===true ? await pedirAlRepo('stock.json',REPO) : await fetch('stock.json?t='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(8000)})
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
      if (fecha && Date.now()-t>vigencia && t!==fecha && lote!==true) throw Error()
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
