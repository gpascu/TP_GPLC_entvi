#!/usr/bin/env bash
# Botón de rescate - automatiza el respaldo y la restauracion 
# Uso: ./scripts/rescate.sh respaldar | verificar | restaurar
#
#   respaldar  : genera backups/tpEVI_GPLC_backup.sql y guarda los conteos de referencia
#   verificar  : restaura el respaldo en un MySQL temporal (no toca el proyecto) y compara conteos
#   restaurar  : reemplaza los datos del proyecto con el respaldo, tras verificarlo, y comprueba el resultado
set -euo pipefail
cd "$(dirname "$0")/.."

DB=tpEVI_GPLC
MYSQL_C=tpEVI_GPLC_mysql
APP_S=tpEVI_GPLC_app
BK=backups/tpEVI_GPLC_backup.sql
REF=backups/tpEVI_GPLC_backup.counts
TMP_C=tpEVI_GPLC_rescate_test
TMP_V=tpevi_gplc_rescate_data

SQL="SELECT (SELECT COUNT(*) FROM tpEVI_GPLC_productos), (SELECT COUNT(*) FROM tpEVI_GPLC_tareas), (SELECT COUNT(*) FROM tpEVI_GPLC_movimientos), (SELECT COUNT(*) FROM tpEVI_GPLC_bitacora);"

# Conteos de las cuatro tablas en el contenedor $1 (una línea: productos tareas movimientos bitácora)
contar() {
  docker exec "$1" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -h127.0.0.1 -uroot -N -B -D '"$DB"' -e "$0"' "$SQL" | tr '\t' ' '
}

# Espera a que MySQL acepte conexiones TCP (el servidor temporal de inicialización no las acepta)
esperar_mysql() {
  for _ in $(seq 1 60); do
    if docker exec "$1" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysqladmin -h127.0.0.1 -uroot ping' >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "ERROR: MySQL de $1 no respondió a tiempo" >&2
  return 1
}

limpiar_tmp() {
  docker rm -f "$TMP_C" >/dev/null 2>&1 || true
  docker volume rm "$TMP_V" >/dev/null 2>&1 || true
}

sha256() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi
}

comparar() { # $1 = obtenido, $2 = esperado
  echo "  esperado (respaldo): $2"
  echo "  obtenido           : $1"
  if [ "$1" = "$2" ]; then
    echo "  RESULTADO: OK, los conteos coinciden"
  else
    echo "  RESULTADO: FALLO, los conteos NO coinciden" >&2
    return 1
  fi
}

cmd_respaldar() {
  mkdir -p backups
  docker exec "$MYSQL_C" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysqldump -uroot --single-transaction --set-gtid-purged=OFF --skip-masking-policies '"$DB"' > /tmp/rescate.sql'
  docker cp "$MYSQL_C:/tmp/rescate.sql" "$BK"
  docker exec "$MYSQL_C" rm -f /tmp/rescate.sql
  contar "$MYSQL_C" > "$REF"
  echo "Respaldo generado: $BK ($(wc -c < "$BK" | tr -d ' ') bytes)"
  echo "SHA-256: $(sha256 "$BK")"
  echo "Conteos de referencia (productos tareas movimientos bitácora): $(cat "$REF")"
}

cmd_verificar() {
  [ -s "$BK" ]  || { echo "ERROR: falta $BK o está vacío. Ejecutá: $0 respaldar" >&2; exit 1; }
  [ -s "$REF" ] || { echo "ERROR: falta $REF. Ejecutá: $0 respaldar" >&2; exit 1; }
  trap limpiar_tmp EXIT
  limpiar_tmp
  SECONDS=0
  echo "Verificando el respaldo en un MySQL temporal..."
  docker volume create "$TMP_V" >/dev/null
  docker run -d --name "$TMP_C" -e MYSQL_ROOT_PASSWORD=admin -e MYSQL_DATABASE="$DB" \
    -v "$TMP_V":/var/lib/mysql mysql:9 >/dev/null
  esperar_mysql "$TMP_C"
  docker cp "$BK" "$TMP_C:/tmp/backup.sql"
  docker exec "$TMP_C" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -h127.0.0.1 -uroot '"$DB"' < /tmp/backup.sql'
  local obtenido esperado
  obtenido=$(contar "$TMP_C")
  esperado=$(cat "$REF")
  local rc=0
  comparar "$obtenido" "$esperado" || rc=$?
  echo "  tiempo de verificación: ${SECONDS} s"
  limpiar_tmp
  return $rc
}

cmd_restaurar() {
  echo "Esto REEMPLAZA las tablas de $DB en $MYSQL_C con el contenido de $BK."
  echo "Los datos cargados después del respaldo se pierden."
  read -r -p "Escribí RESTAURAR para continuar: " resp
  [ "$resp" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }

  # Nunca se restaura un respaldo que no se haya podido recuperar antes
  cmd_verificar

  SECONDS=0
  echo "Restaurando en el proyecto..."
  docker compose stop "$APP_S"
  docker cp "$BK" "$MYSQL_C:/tmp/backup.sql"
  docker exec "$MYSQL_C" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot '"$DB"' < /tmp/backup.sql'
  docker exec "$MYSQL_C" rm -f /tmp/backup.sql
  docker compose start "$APP_S"

  local puerto
  puerto=$(sed -n 's/^TP_EVI_GPLC_HTTP_PORT=//p' .env 2>/dev/null || true)
  puerto=${puerto:-8080}
  local sano=0
  for _ in $(seq 1 30); do
    if curl -fs "http://127.0.0.1:${puerto}/api/health" >/dev/null 2>&1; then sano=1; break; fi
    sleep 2
  done
  [ "$sano" = 1 ] || { echo "ERROR: /api/health no respondió tras restaurar" >&2; exit 1; }
  echo "  /api/health: OK"

  comparar "$(contar "$MYSQL_C")" "$(cat "$REF")"
  echo "  tiempo de recuperación (RTO medido): ${SECONDS} s"
}

case "${1:-}" in
  respaldar) cmd_respaldar ;;
  verificar) cmd_verificar ;;
  restaurar) cmd_restaurar ;;
  *) echo "Uso: $0 respaldar | verificar | restaurar" >&2; exit 2 ;;
esac