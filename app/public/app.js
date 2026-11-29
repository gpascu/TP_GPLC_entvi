'use strict';
const $ = (id) => document.getElementById(id);
let productos = [], tareas = [], movimientos = [], bitacora = [];
function message(text, error = false) {
  const el = $('mensaje');
  el.textContent = text;
  el.className = 'show' + (error ? ' error' : '');
}
// Centralizamos los errores para que los formularios muestren el mensaje de la API.
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {'Content-Type':'application/json', ...(options.headers || {})},
  });
  const data = await response.json().catch(() => ({error:'Respuesta inválida'}));
  if (!response.ok) throw new Error(data.error || `Error HTTP ${response.status}`);
  return data;
}
function td(tr, text, className = '') {
  const el = document.createElement('td');
  el.textContent = String(text ?? '—');
  if (className) el.className = className;
  tr.append(el);
  return el;
}
function button(parent, text, action, style = '') {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text;
  b.className = ('mini ' + style).trim();
  b.addEventListener('click', action);
  parent.append(b);
}
function emptyTable(tbody, cols) {
  const r = document.createElement('tr');
  const c = document.createElement('td');
  c.colSpan = cols; c.textContent = 'No hay registros todavía.'; c.className='muted';
  r.append(c);tbody.append(r);
}
function pill(tr, text, klass) {
  const cell = document.createElement('td');
  const el = document.createElement('span');
  el.className = 'pill ' + klass; el.textContent = text;
  cell.append(el);tr.append(cell);
}
// Armamos las tarjetas con nodos: los datos cargados nunca se interpretan como HTML.
function renderProductos() {
  const grid = $('tarjetas-productos');
  const query = $('buscar-productos').value.trim().toLocaleLowerCase('es');
  const filtro = $('filtro-stock').value;
  const visibles = productos.filter(p => {
    const coincide = [p.sku, p.nombre, p.categoria, p.ubicacion]
      .some(valor => String(valor ?? '').toLocaleLowerCase('es').includes(query));
    return coincide && (filtro === 'todos' || (filtro === 'agotado' ? Number(p.stock) === 0 : Number(p.stock) > 0));
  });
  grid.replaceChildren();
  $('conteo-productos').textContent = `${visibles.length} de ${productos.length} productos`;
  if (!visibles.length) grid.append(crearNodo('p', productos.length ? 'No encontramos productos con esos filtros.' : 'Todavía no hay productos. Cargá el primero desde el formulario.', 'empty-state'));
  visibles.forEach(p => {
    const card = crearNodo('article', '', 'product-card');
    const header = crearNodo('div', '', 'card-top');
    header.append(crearNodo('span', p.sku, 'sku'), crearNodo('span', Number(p.stock) ? 'Disponible' : 'Sin stock', `pill ${Number(p.stock) ? 'success' : 'warning'}`));
    const stock = crearNodo('div', '', 'stock-value');
    stock.append(crearNodo('strong', Number(p.stock).toLocaleString('es')), crearNodo('span', 'unidades'));
    const actions = crearNodo('div', '', 'actions');
    button(actions, 'Editar', () => editProducto(p), 'secondary');
    button(actions, '+ Ingreso', () => mover(p, 'INGRESO'), 'secondary');
    button(actions, '− Egreso', () => mover(p, 'EGRESO'), 'secondary');
    button(actions, 'Eliminar', () => delProducto(p), 'danger');
    card.append(header, crearNodo('h3', p.nombre), crearNodo('p', p.categoria, 'category'), stock, crearNodo('p', `Ubicación: ${p.ubicacion}`, 'location'), actions);
    grid.append(card);
  });
  $('kpi-productos').textContent = productos.length.toLocaleString('es');
  $('kpi-stock').textContent = productos.reduce((s, p) => s + Number(p.stock), 0).toLocaleString('es');
  const select = $('tarea-producto'), anterior = select.value;
  select.replaceChildren(new Option('Ninguno', ''));
  productos.forEach(p => select.add(new Option(`${p.sku} · ${p.nombre}`, p.id)));
  select.value = productos.some(p => String(p.id) === anterior) ? anterior : '';
}
function crearNodo(tag, texto = '', clase = '') {
  const nodo = document.createElement(tag);
  nodo.textContent = texto;
  nodo.className = clase;
  return nodo;
}
function renderTareas() {
  const body=$('tabla-tareas');body.replaceChildren();
  if (!tareas.length) emptyTable(body,5);
  for(const t of tareas){
    const r=document.createElement('tr'),info=td(r,t.titulo);
    const small=document.createElement('small');small.textContent=t.descripcion||'Sin descripción';info.append(small);
    pill(r,t.estado.replaceAll('_',' '),t.estado==='COMPLETADA'?'success':t.estado==='EN_PROCESO'?'blue':'warning');
    pill(r,t.prioridad,t.prioridad==='ALTA'?'warning':'');
    td(r,t.producto_nombre||'Sin producto');
    const c=document.createElement('td'),a=document.createElement('div');a.className='actions';
    button(a,'Editar',()=>editTarea(t),'secondary');
    button(a,'Eliminar',()=>delTarea(t),'danger');
    c.append(a);r.append(c);body.append(r);
  }
  $('kpi-tareas').textContent=tareas.filter(t=>t.estado!=='COMPLETADA').length;
}
function renderMovimientos(){
  const body=$('tabla-movimientos');body.replaceChildren();
  if(!movimientos.length)emptyTable(body,6);
  for(const m of movimientos){
    const r=document.createElement('tr');td(r,m.creado_en);td(r,m.sku_producto,'monospace');
    pill(r,m.tipo,m.tipo==='INGRESO'?'success':'warning');td(r,m.cantidad);
    td(r,`${m.stock_anterior} → ${m.stock_nuevo}`);td(r,m.motivo);body.append(r);
  }
}
function renderBitacora(){
  const body=$('tabla-bitacora');body.replaceChildren();
  if(!bitacora.length)emptyTable(body,6);
  for(const e of bitacora){
    const r=document.createElement('tr');td(r,e.creado_en);td(r,e.entidad);td(r,e.accion);td(r,e.registro_id);
    td(r,e.request_id,'monospace');
    td(r,typeof e.detalle==='string'?e.detalle:JSON.stringify(e.detalle),'detail');body.append(r);
  }
  $('kpi-eventos').textContent=bitacora.length;
}
let actualizando = false;
// Evitamos refrescos superpuestos y conservamos los datos anteriores si falla una consulta.
async function refresh(){
  if (actualizando) return;
  actualizando = true;
  $('actualizar').disabled = true;
  document.querySelector('main').setAttribute('aria-busy', 'true');
  try{
    await api('/api/health');
    $('estado-api').className='online';$('estado-api').textContent='● MySQL conectada';
    [productos,tareas,movimientos,bitacora]=await Promise.all([
      api('/api/productos'),api('/api/tareas'),api('/api/movimientos'),api('/api/bitacora')
    ]);
    renderProductos();renderTareas();renderMovimientos();renderBitacora();
  }catch(e){$('estado-api').className='online offline';$('estado-api').textContent='● Sin conexión';message(e.message,true);}
  finally { actualizando = false; $('actualizar').disabled = false; document.querySelector('main').setAttribute('aria-busy', 'false'); }
}
function resetProducto(){
  $('form-producto').reset();$('producto-id').value='';$('producto-stock').disabled=false;
  $('titulo-producto').textContent='Nuevo producto';
}
function editProducto(p){
  document.querySelector('[data-tab="productos"]').click();
  $('producto-id').value=p.id;$('producto-sku').value=p.sku;$('producto-nombre').value=p.nombre;
  $('producto-categoria').value=p.categoria;$('producto-ubicacion').value=p.ubicacion;
  $('producto-stock').value=p.stock;$('producto-stock').disabled=true;
  $('titulo-producto').textContent=`Editar producto #${p.id}`;
  $('form-producto').scrollIntoView({behavior:'smooth',block:'start'});
}
async function delProducto(p){
  if(!confirm(`¿Eliminar ${p.nombre}? Los movimientos y la bitácora conservarán su historial.`))return;
  try{await api(`/api/productos/${p.id}`,{method:'DELETE'});message('Producto eliminado y auditado.');resetProducto();await refresh();}
  catch(e){message(e.message,true);}
}
let movimientoActual = null;
// Guardamos solo el producto y el tipo; el servidor vuelve a comprobar el stock al confirmar.
function mover(producto, tipo) {
  movimientoActual = {producto, tipo};
  $('form-movimiento').reset();
  $('error-movimiento').textContent = '';
  $('titulo-movimiento').textContent = tipo === 'INGRESO' ? 'Registrar ingreso' : 'Registrar egreso';
  $('resumen-movimiento').textContent = `${producto.nombre} · Stock actual: ${producto.stock}`;
  $('movimiento-motivo').value = tipo === 'INGRESO' ? 'Reposición' : 'Salida de mercadería';
  $('dialogo-movimiento').showModal();
}
$('cerrar-movimiento').addEventListener('click', () => $('dialogo-movimiento').close());
$('form-movimiento').addEventListener('submit', async event => {
  event.preventDefault();
  if (!movimientoActual) return;
  const {producto, tipo} = movimientoActual;
  const cantidad = Number($('movimiento-cantidad').value);
  const motivo = $('movimiento-motivo').value.trim();
  if (!Number.isSafeInteger(cantidad) || cantidad <= 0 || !motivo) {
    $('error-movimiento').textContent = 'Revisá la cantidad y escribí un motivo.';
    return;
  }
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  $('cerrar-movimiento').disabled = true;
  try {
    const result = await api(`/api/productos/${producto.id}/movimientos`, {
      method: 'POST', body: JSON.stringify({tipo, cantidad, motivo})
    });
    $('dialogo-movimiento').close();
    message(`Movimiento guardado. Stock: ${result.stock_anterior} → ${result.stock_nuevo}.`);
    await refresh();
  } catch (error) { $('error-movimiento').textContent = error.message; }
  finally {
    if (submit) submit.disabled = false;
    $('cerrar-movimiento').disabled = false;
  }
});
function resetTarea(){
  $('form-tarea').reset();$('tarea-id').value='';$('titulo-tarea').textContent='Nueva tarea';
}
function editTarea(t){
  document.querySelector('[data-tab="tareas"]').click();
  $('tarea-id').value=t.id;$('tarea-titulo').value=t.titulo;$('tarea-descripcion').value=t.descripcion||'';
  $('tarea-estado').value=t.estado;$('tarea-prioridad').value=t.prioridad;
  $('tarea-producto').value=t.producto_id||'';$('titulo-tarea').textContent=`Editar tarea #${t.id}`;
  $('form-tarea').scrollIntoView({behavior:'smooth',block:'start'});
}
async function delTarea(t){
  if(!confirm(`¿Eliminar la tarea "${t.titulo}"?`))return;
  try{await api(`/api/tareas/${t.id}`,{method:'DELETE'});message('Tarea eliminada y auditada.');resetTarea();await refresh();}
  catch(e){message(e.message,true);}
}
$('form-producto').addEventListener('submit',async(e)=>{
  e.preventDefault();
  const submit = e.currentTarget.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  const id=$('producto-id').value;
  const data={sku:$('producto-sku').value,nombre:$('producto-nombre').value,
    categoria:$('producto-categoria').value,ubicacion:$('producto-ubicacion').value};
  if(!id)data.stock=Number($('producto-stock').value);
  try{await api(id?`/api/productos/${id}`:'/api/productos',{
    method:id?'PUT':'POST',body:JSON.stringify(data)
  });message(id?'Producto modificado y auditado.':'Producto creado y auditado.');resetProducto();await refresh();}
  catch(e){message(e.message,true);}
  finally { submit.disabled = false; }
});
$('form-tarea').addEventListener('submit',async(e)=>{
  e.preventDefault();
  const submit = e.currentTarget.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  const id=$('tarea-id').value;
  const data={titulo:$('tarea-titulo').value,descripcion:$('tarea-descripcion').value,
    estado:$('tarea-estado').value,prioridad:$('tarea-prioridad').value,
    producto_id:$('tarea-producto').value||null};
  try{await api(id?`/api/tareas/${id}`:'/api/tareas',{
    method:id?'PUT':'POST',body:JSON.stringify(data)
  });message(id?'Tarea modificada y auditada.':'Tarea creada y auditada.');resetTarea();await refresh();}
  catch(e){message(e.message,true);}
  finally { submit.disabled = false; }
});
$('buscar-productos').addEventListener('input', renderProductos);
$('filtro-stock').addEventListener('change', renderProductos);
$('cancelar-producto').addEventListener('click',resetProducto);
$('cancelar-tarea').addEventListener('click',resetTarea);
$('actualizar').addEventListener('click',refresh);
document.querySelectorAll('[data-tab]').forEach(tab=>tab.addEventListener('click',()=>{
  document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b===tab));
  document.querySelectorAll('.panel').forEach(panel=>panel.classList.toggle('hidden',panel.id!==`panel-${tab.dataset.tab}`));
}));
refresh();
