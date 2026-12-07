#!/usr/bin/env bash
# Boton de rescate - tpEVI_GPLC
# Se ejecuta DENTRO de un contenedor (servicio tpEVI_GPLC_rescate de compose.yaml), por lo que
# funciona igual en macOS, Windows y Linux. Uso:
#   docker compose --profile rescate run --rm tpEVI_GPLC_rescate respaldar
#   docker compose --profile rescate run --rm tpEVI_GPLC_rescate verificar
#   docker compose --profile rescate run --rm tpEVI_GPLC_rescate restaurar
#
#   respaldar : genera /backups/tpEVI_GPLC_backup.sql y guarda los conteos de referencia
#   verificar : restaura el respaldo en un MySQL temporal DENTRO de este contenedor y compara conteos
#   restaurar : verifica, reemplaza las tablas de MySQL con el respaldo y comprueba /api/health y conteos
set -euo pipefail

DB=tpEVI_GPLC
DB_HOST=tpEVI_GPLC_mysql
WEB_HOST=tpEVI_GPLC_nginx
BK=/backups/tpEVI_GPLC_backup.sql
REF=/backups/tpEVI_GPLC_backup.counts
export MYSQL_PWD="${ROOT_PASSWORD:?Falta ROOT_PASSWORD: revisa el archivo .env}"

SQL="SELECT (SELECT COUNT(*) FROM tpEVI_GPLC_productos), (SELECT COUNT(*) FROM tpEVI_GPLC_tareas), (SELECT COUNT(*) FROM tpEVI_GPLC_movimientos), (SELECT COUNT(*) FROM tpEVI_GPLC_bitacora);"

WORK=""
SOCK=""

# Conteos en el MySQL del proyecto (por la red interna)
contar_remoto() {
  mysql -h "$DB_HOST" -uroot -N -B -D "$DB" -e "$SQL" | tr '\t' ' '
}

# Cliente y administrador del MySQL temporal (root sin contrasena, solo por socket local)
local_mysql() { env -u MYSQL_PWD mysql --no-defaults -uroot -S "$SOCK" "$@"; }
local_admin() { env -u MYSQL_PWD mysqladmin --no-defaults -uroot -S "$SOCK" "$@"; }

esperar_remoto() {
  for _ in $(seq 1 60); do
    if mysqladmin -h "$DB_HOST" -uroot ping >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  echo "ERROR: MySQL ($DB_HOST) no respondio a tiempo" >&2
  return 1
}

limpiar_local() {
  if [ -n "$WORK" ]; then
    if [ -S "$SOCK" ]; then
      local_admin shutdown >/dev/null 2>&1 || true
      sleep 1
    fi
    rm -rf "$WORK"
    WORK=""
  fi
}
trap limpiar_local EXIT

sha256() { sha256sum "$1" | cut -d' ' -f1; }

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

# Pide /api/health a Nginx por la red interna (HTTP simple, sin curl)
web_sana() {
  local linea
  linea=$( { exec 3<>"/dev/tcp/$WEB_HOST/80" \
    && printf 'GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n' >&3 \
    && head -n1 <&3; } 2>/dev/null ) || true
  case "$linea" in *" 200 "*) return 0 ;; *) return 1 ;; esac
}

cmd_respaldar() {
  esperar_remoto
  mysqldump -h "$DB_HOST" -uroot --single-transaction --set-gtid-purged=OFF --skip-masking-policies "$DB" > "$BK.tmp"
  mv "$BK.tmp" "$BK"
  contar_remoto > "$REF"
  echo "Respaldo generado: backups/tpEVI_GPLC_backup.sql ($(wc -c < "$BK") bytes)"
  echo "SHA-256: $(sha256 "$BK")"
  echo "Conteos de referencia (productos tareas movimientos bitacora): $(cat "$REF")"
}

cmd_verificar() {
  [ -s "$BK" ]  || { echo "ERROR: falta backups/tpEVI_GPLC_backup.sql o esta vacio. Ejecuta: respaldar" >&2; exit 1; }
  [ -s "$REF" ] || { echo "ERROR: falta backups/tpEVI_GPLC_backup.counts. Ejecuta: respaldar" >&2; exit 1; }
  SECONDS=0
  echo "Verificando el respaldo en un MySQL temporal dentro de este contenedor..."
  WORK=$(mktemp -d)
  SOCK="$WORK/mysql.sock"
  chown mysql:mysql "$WORK"
  mysqld --no-defaults --initialize-insecure --user=mysql --datadir="$WORK/data" >"$WORK/init.log" 2>&1 \
    || { tail -n 20 "$WORK/init.log" >&2; exit 1; }
  mysqld --no-defaults --user=mysql --datadir="$WORK/data" --socket="$SOCK" \
    --skip-networking --mysqlx=OFF --skip-log-bin \
    --pid-file="$WORK/mysqld.pid" --log-error="$WORK/error.log" >/dev/null 2>&1 &
  for _ in $(seq 1 60); do
    if local_admin ping >/dev/null 2>&1; then break; fi
    sleep 1
  done
  local_admin ping >/dev/null 2>&1 || { echo "ERROR: el MySQL temporal no arranco" >&2; tail -n 20 "$WORK/error.log" >&2; exit 1; }
  local_mysql -e "CREATE DATABASE \`$DB\`"
  local_mysql "$DB" < "$BK"
  local obtenido esperado rc=0
  obtenido=$(local_mysql -N -B -D "$DB" -e "$SQL" | tr '\t' ' ')
  esperado=$(cat "$REF")
  comparar "$obtenido" "$esperado" || rc=$?
  echo "  tiempo de verificacion: ${SECONDS} s"
  limpiar_local
  return $rc
}

cmd_restaurar() {
  [ -t 0 ] || { echo "ERROR: restaurar necesita una terminal interactiva (no uses -T)" >&2; exit 1; }
  echo "Esto REEMPLAZA las tablas de $DB en $DB_HOST con el contenido de backups/tpEVI_GPLC_backup.sql."
  echo "Los datos cargados despues del respaldo se pierden."
  read -r -p "Escribi RESTAURAR para continuar: " resp
  [ "$resp" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }

  # Nunca se restaura un respaldo que no se haya podido recuperar antes
  cmd_verificar

  SECONDS=0
  echo "Restaurando en el proyecto..."
  esperar_remoto
  mysql -h "$DB_HOST" -uroot "$DB" < "$BK"

  local sano=0
  for _ in $(seq 1 30); do
    if web_sana; then sano=1; break; fi
    sleep 2
  done
  [ "$sano" = 1 ] || { echo "ERROR: /api/health no respondio 200 tras restaurar" >&2; exit 1; }
  echo "  /api/health: OK"

  comparar "$(contar_remoto)" "$(cat "$REF")"
  echo "  tiempo de restauracion (etapa de importacion): ${SECONDS} s"
}

case "${1:-}" in
  respaldar) cmd_respaldar ;;
  verificar) cmd_verificar ;;
  restaurar) cmd_restaurar ;;
  *) echo "Uso: respaldar | verificar | restaurar" >&2; exit 2 ;;
esac