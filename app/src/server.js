'use strict';
// tpEVI_GPLC - API HTTP sin framework; MySQL mediante consultas parametrizadas.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');

const PORT = Number(process.env.PORT || 3000);
const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 8,
  queueLimit: 0,
  decimalNumbers: true,
});

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const allowedStates = new Set(['PENDIENTE', 'EN_PROCESO', 'COMPLETADA']);
const allowedPriorities = new Set(['BAJA', 'MEDIA', 'ALTA']);
const allowedMovements = new Set(['INGRESO', 'EGRESO']);

function log(level, event, extra = {}) {
  console.log(JSON.stringify({ts: new Date().toISOString(), proyecto: 'tpEVI_GPLC', level, event, ...extra}));
}
function requiredText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new ApiError(400, `${field}: texto obligatorio de 1 a ${maxLength} caracteres`);
  }
  return value.trim();
}
function optionalText(value, field, maxLength, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new ApiError(400, `${field}: texto de hasta ${maxLength} caracteres`);
  }
  return value.trim();
}
function positiveId(value, field = 'id') {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') {
    throw new ApiError(400, `${field}: ingresá un número entero`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new ApiError(400, `${field}: id inválido`);
  return n;
}
function quantity(value, field, allowZero = false) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') {
    throw new ApiError(400, `${field}: ingresá un número entero`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < (allowZero ? 0 : 1) || n > 100000000) {
    throw new ApiError(400, `${field}: número entero entre ${allowZero ? '0' : '1'} y 100000000`);
  }
  return n;
}
function choice(value, field, allowed, fallback) {
  const v = value === undefined ? fallback : value;
  if (typeof v !== 'string' || !allowed.has(v)) {
    throw new ApiError(400, `${field}: valor inválido`);
  }
  return v;
}
function nullableProduct(value) {
  return value === undefined || value === null || value === '' ? null : positiveId(value, 'producto_id');
}
function productBody(body, creating) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Datos inválidos');
  const record = {
    sku: requiredText(body.sku, 'sku', 50),
    nombre: requiredText(body.nombre, 'nombre', 120),
    categoria: optionalText(body.categoria, 'categoria', 80, 'General') || 'General',
    ubicacion: optionalText(body.ubicacion, 'ubicacion', 80, 'Sin asignar') || 'Sin asignar',
  };
  if (creating) record.stock = quantity(body.stock ?? 0, 'stock', true);
  return record;
}
function taskBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Datos inválidos');
  return {
    titulo: requiredText(body.titulo, 'titulo', 160),
    descripcion: optionalText(body.descripcion, 'descripcion', 6000),
    estado: choice(body.estado, 'estado', allowedStates, 'PENDIENTE'),
    prioridad: choice(body.prioridad, 'prioridad', allowedPriorities, 'MEDIA'),
    producto_id: nullableProduct(body.producto_id),
  };
}
// Limitamos el cuerpo antes de procesarlo para no aceptar cargas enormes.
async function readBody(req) {
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    throw new ApiError(415, 'Enviar Content-Type: application/json');
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) throw new ApiError(413, 'El contenido supera 64 KB');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'JSON inválido'); }
}
// El cambio y su auditoría se confirman juntos. Si algo falla, se deshace todo.
async function transaction(db, callback) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}
// Usamos la misma conexión de la operación para no dejar cambios sin registrar.
async function audit(connection, reqId, entidad, accion, registroId, detalle) {
  await connection.execute(
    'INSERT INTO tpEVI_GPLC_bitacora (entidad, accion, registro_id, request_id, detalle) VALUES (?, ?, ?, ?, ?)',
    [entidad, accion, registroId, reqId, JSON.stringify(detalle)]
  );
}
async function getRecord(connection, table, id, lock = false) {
  // Los nombres de tabla son constantes internas; nunca vienen de parámetros HTTP.
  const [rows] = await connection.query(`SELECT * FROM ${table} WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows.length) throw new ApiError(404, 'Registro inexistente');
  return rows[0];
}
async function productExists(connection, id) {
  if (id === null) return;
  const [rows] = await connection.execute('SELECT id FROM tpEVI_GPLC_productos WHERE id = ?', [id]);
  if (!rows.length) throw new ApiError(400, 'El producto relacionado no existe');
}
function send(res, code, value, requestId) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Request-ID': requestId,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

// Las rutas mantienen las tablas y los campos del proyecto original.
async function route(db, req, path, id, reqId) {
  const m = req.method;
  if (path === '/api/health' && m === 'GET') {
    await db.query('SELECT 1');
    return {status: 200, data: {estado: 'ok', proyecto: 'tpEVI_GPLC', base_datos: 'conectada'}};
  }
  if (path === '/api/productos' && !id && m === 'GET') {
    const [rows] = await db.query('SELECT * FROM tpEVI_GPLC_productos ORDER BY id DESC');
    return {status: 200, data: rows};
  }
  if (path === '/api/productos' && !id && m === 'POST') {
    const obj = productBody(await readBody(req), true);
    const created = await transaction(db, async (con) => {
      const [r] = await con.execute(
        'INSERT INTO tpEVI_GPLC_productos (sku, nombre, categoria, stock, ubicacion) VALUES (?, ?, ?, ?, ?)',
        [obj.sku, obj.nombre, obj.categoria, obj.stock, obj.ubicacion]
      );
      await audit(con, reqId, 'PRODUCTO', 'CREAR', r.insertId, {nuevo: obj});
      return await getRecord(con, 'tpEVI_GPLC_productos', r.insertId);
    });
    return {status: 201, data: created};
  }
  if (path === '/api/productos' && id && m === 'GET') {
    const item = await transaction(db, c => getRecord(c, 'tpEVI_GPLC_productos', id));
    return {status: 200, data: item};
  }
  if (path === '/api/productos' && id && m === 'PUT') {
    const obj = productBody(await readBody(req), false);
    const changed = await transaction(db, async (con) => {
      const old = await getRecord(con, 'tpEVI_GPLC_productos', id, true);
      await con.execute(
        'UPDATE tpEVI_GPLC_productos SET sku=?, nombre=?, categoria=?, ubicacion=? WHERE id=?',
        [obj.sku, obj.nombre, obj.categoria, obj.ubicacion, id]
      );
      await audit(con, reqId, 'PRODUCTO', 'EDITAR', id, {anterior: old, nuevo: obj});
      return await getRecord(con, 'tpEVI_GPLC_productos', id);
    });
    return {status: 200, data: changed};
  }
  if (path === '/api/productos' && id && m === 'DELETE') {
    const deleted = await transaction(db, async (con) => {
      const old = await getRecord(con, 'tpEVI_GPLC_productos', id, true);
      await con.execute('DELETE FROM tpEVI_GPLC_productos WHERE id=?', [id]);
      await audit(con, reqId, 'PRODUCTO', 'ELIMINAR', id, {anterior: old});
      return {eliminado: true, id};
    });
    return {status: 200, data: deleted};
  }
  if (path === '/api/productos/movimientos' && id && m === 'POST') {
    const body = await readBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Datos inválidos');
    const tipo = choice(body.tipo, 'tipo', allowedMovements);
    const cant = quantity(body.cantidad, 'cantidad');
    const motivo = requiredText(body.motivo, 'motivo', 200);
    const movement = await transaction(db, async (con) => {
      const old = await getRecord(con, 'tpEVI_GPLC_productos', id, true);
      const next = Number(old.stock) + (tipo === 'INGRESO' ? cant : -cant);
      if (next < 0) throw new ApiError(409, 'Stock insuficiente para el egreso');
      if (next > 4294967295) throw new ApiError(409, 'Stock excede el máximo permitido');
      await con.execute('UPDATE tpEVI_GPLC_productos SET stock = ? WHERE id=?', [next, id]);
      const [r] = await con.execute(
        'INSERT INTO tpEVI_GPLC_movimientos (producto_id, sku_producto, tipo, cantidad, stock_anterior, stock_nuevo, motivo) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, old.sku, tipo, cant, old.stock, next, motivo]
      );
      await audit(con, reqId, 'PRODUCTO', tipo, id,
        {movimiento_id: r.insertId, sku: old.sku, cantidad: cant, stock_anterior: old.stock, stock_nuevo: next, motivo});
      return {movimiento_id: r.insertId, producto_id: id, stock_anterior: old.stock, stock_nuevo: next};
    });
    return {status: 201, data: movement};
  }
  if (path === '/api/tareas' && !id && m === 'GET') {
    const [rows] = await db.query(
      'SELECT t.*, p.nombre AS producto_nombre FROM tpEVI_GPLC_tareas t LEFT JOIN tpEVI_GPLC_productos p ON p.id = t.producto_id ORDER BY t.id DESC'
    );
    return {status: 200, data: rows};
  }
  if (path === '/api/tareas' && !id && m === 'POST') {
    const obj = taskBody(await readBody(req));
    const created = await transaction(db, async (con) => {
      await productExists(con, obj.producto_id);
      const [r] = await con.execute(
        'INSERT INTO tpEVI_GPLC_tareas (titulo, descripcion, estado, prioridad, producto_id) VALUES (?, ?, ?, ?, ?)',
        [obj.titulo, obj.descripcion, obj.estado, obj.prioridad, obj.producto_id]
      );
      await audit(con, reqId, 'TAREA', 'CREAR', r.insertId, {nuevo: obj});
      return await getRecord(con, 'tpEVI_GPLC_tareas', r.insertId);
    });
    return {status: 201, data: created};
  }
  if (path === '/api/tareas' && id && m === 'GET') {
    return {status: 200, data: await transaction(db, c => getRecord(c, 'tpEVI_GPLC_tareas', id))};
  }
  if (path === '/api/tareas' && id && m === 'PUT') {
    const obj = taskBody(await readBody(req));
    const changed = await transaction(db, async (con) => {
      const old = await getRecord(con, 'tpEVI_GPLC_tareas', id, true);
      await productExists(con, obj.producto_id);
      await con.execute(
        'UPDATE tpEVI_GPLC_tareas SET titulo=?, descripcion=?, estado=?, prioridad=?, producto_id=? WHERE id=?',
        [obj.titulo, obj.descripcion, obj.estado, obj.prioridad, obj.producto_id, id]
      );
      await audit(con, reqId, 'TAREA', 'EDITAR', id, {anterior: old, nuevo: obj});
      return await getRecord(con, 'tpEVI_GPLC_tareas', id);
    });
    return {status: 200, data: changed};
  }
  if (path === '/api/tareas' && id && m === 'DELETE') {
    const deleted = await transaction(db, async (con) => {
      const old = await getRecord(con, 'tpEVI_GPLC_tareas', id, true);
      await con.execute('DELETE FROM tpEVI_GPLC_tareas WHERE id=?', [id]);
      await audit(con, reqId, 'TAREA', 'ELIMINAR', id, {anterior: old});
      return {eliminado: true, id};
    });
    return {status: 200, data: deleted};
  }
  if (path === '/api/movimientos' && m === 'GET') {
    const [rows] = await db.query('SELECT * FROM tpEVI_GPLC_movimientos ORDER BY id DESC LIMIT 100');
    return {status: 200, data: rows};
  }
  if (path === '/api/bitacora' && m === 'GET') {
    const [rows] = await db.query('SELECT * FROM tpEVI_GPLC_bitacora ORDER BY id DESC LIMIT 100');
    return {status: 200, data: rows};
  }
  throw new ApiError(404, 'Ruta inexistente');
}

// Solo publicamos estos archivos; nunca exponemos el servidor ni las credenciales.
const publicFiles = new Map([
  ['/', ['../public/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['../public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['../public/app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['../public/styles.css', 'text/css; charset=utf-8']],
  ['/style.css', ['../public/style.css', 'text/css; charset=utf-8']]
]);
async function serveStatic(req, res, pathname, requestId) {
  const file = publicFiles.get(pathname);
  if (!file) return false;
  if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, 'Método no permitido');
  const content = await fs.readFile(path.join(__dirname, file[0]));
  res.writeHead(200, {
    'Content-Type': file[1], 'Content-Length': content.length,
    'X-Content-Type-Options': 'nosniff', 'X-Request-ID': requestId,
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'same-origin',
  });
  res.end(req.method === 'HEAD' ? undefined : content);
  return true;
}

function createHandler(db, logger = log) {
  return async (req, res) => {
    const started = Date.now();
    // Generamos el ID localmente: no confiamos en IDs suministrados por el cliente.
    const requestId = crypto.randomUUID();
    let status = 500;
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
      if (await serveStatic(req, res, pathname, requestId)) { status = 200; return; }
      let base = pathname, id = null;
      const match = pathname.match(/^\/api\/(productos|tareas)\/([1-9]\d*)(\/movimientos)?$/);
      if (match) {
        base = `/api/${match[1]}${match[3] || ''}`;
        id = positiveId(match[2]);
      }
      const result = await route(db, req, base, id, requestId);
      status = result.status;
      send(res, status, result.data, requestId);
    } catch (error) {
      if (error.code === 'ER_ROW_IS_REFERENCED_2') error = new ApiError(409, 'No se puede eliminar: hay registros relacionados con este producto');
      if (error.code === 'ER_DUP_ENTRY') error = new ApiError(409, 'El SKU ya existe');
      if (error.code === 'ER_NO_REFERENCED_ROW_2') error = new ApiError(400, 'Referencia a un producto inexistente');
      status = error instanceof ApiError ? error.status : 500;
      if (status === 500) logger('error', 'error_servidor', {request_id: requestId, mensaje: error.message});
      if (!res.headersSent) send(res, status, {error: status === 500 ? 'Error interno' : error.message}, requestId);
    } finally {
      logger(status >= 500 ? 'error' : 'info', 'http_request', {
        request_id: requestId, metodo: req.method, ruta: pathname, estado_http: status,
        duracion_ms: Date.now() - started,
      });
    }
  };
}

const server = http.createServer(createHandler(pool));

server.requestTimeout = 30000;
server.headersTimeout = 35000;
if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => log('info', 'inicio', {puerto: PORT}));
}
async function shutdown() {
  log('info', 'apagado_solicitado');
  server.close(async () => { await pool.end(); process.exit(0); });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = {
  createHandler, route, log,
  requiredText, optionalText, positiveId, quantity, choice, productBody, taskBody,
};
