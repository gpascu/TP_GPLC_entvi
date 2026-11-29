USE tpEVI_GPLC;

INSERT INTO tpEVI_GPLC_productos
(sku, nombre, categoria, stock, ubicacion)
VALUES
('TPEVI-001', 'Cajas de carton', 'Embalaje', 30, 'Estante A1'),
('TPEVI-002', 'Cinta de embalaje', 'Insumos', 75, 'Estante A2'),
('TPEVI-003', 'Marcadores permanentes', 'Papeleria', 18, 'Estante B1');

INSERT INTO tpEVI_GPLC_tareas
(titulo, descripcion, estado, prioridad, producto_id)
VALUES
(
  'Revisar existencias del pasillo A',
  'Comparar stock fisico y registrado.',
  'PENDIENTE',
  'ALTA',
  1
),
(
  'Ordenar el estante B1',
  'Acomodar cajas y rotulos.',
  'EN_PROCESO',
  'MEDIA',
  3
);

INSERT INTO tpEVI_GPLC_movimientos
(
  producto_id,
  sku_producto,
  tipo,
  cantidad,
  stock_anterior,
  stock_nuevo,
  motivo
)
VALUES
(
  1,
  'TPEVI-001',
  'INGRESO',
  10,
  20,
  30,
  'Carga inicial'
),
(
  2,
  'TPEVI-002',
  'INGRESO',
  25,
  50,
  75,
  'Reposicion inicial'
);