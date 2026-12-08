# tpEVI_GPLC - Control de depósito

Trabajo práctico integrador de Entornos Virtualizados, TUTI, UTN Santa Fe, 2026.

Integrantes: Guillermo Pascuzzi y Luisina Contigiani.

El proyecto consiste en una aplicación web para administrar los productos de un depósito, organizar tareas y registrar ingresos y egresos de mercadería. Las operaciones quedan almacenadas en MySQL junto con su historial de auditoría.

Repositorio: https://github.com/gpascu/TP_GPLC_entvi

## 1. Tecnologías y arquitectura

La aplicación se levanta mediante Docker Compose, utilizando tres servicios:

| Servicio | Imagen | Función | Puerto |
| --- | --- | --- | --- |
| tpEVI_GPLC_nginx | nginx:1.31-alpine | Proxy inverso | 80, publicado en el host |
| tpEVI_GPLC_app | tpevi_gplc_app:1.0.0, construida desde node:22.23-alpine3.24 | Frontend y API REST | 3000 interno |
| tpEVI_GPLC_mysql | mysql:9 | Base de datos | 3306 interno |

Nginx es el único punto de entrada desde el equipo anfitrión. Recibe las solicitudes del navegador y las reenvía a la aplicación Node.js, que se comunica con MySQL. Los puertos de Node.js y MySQL no se publican en el host.

Se utilizan dos redes bridge: `tpEVI_GPLC_publica`, a la que pertenece Nginx, y `tpEVI_GPLC_interna`, a la que pertenecen los tres servicios. Esta última tiene `internal: true`. Los servicios se comunican por nombre, sin depender de direcciones IP fijas.

Los datos de MySQL se guardan en el volumen `tpevi_gplc_tpEVI_GPLC_mysql_data`, montado en `/var/lib/mysql`.

[Diagrama de arquitectura](docs/dockerArquitectura.png)

## 2. Requisitos

- Docker Desktop iniciado (Windows o macOS), o Docker Engine con Docker Compose compatible con el comando `docker compose`.
- Git para clonar el repositorio, o descargar el ZIP desde GitHub.
- Conexión a Internet para descargar las imágenes y las dependencias durante la construcción.
- Un puerto HTTP libre en el equipo anfitrión.

No es necesario instalar Node.js, MySQL ni Nginx en el equipo. Los tres se ejecutan en contenedores.

Comprobar que Docker esté funcionando:

```sh
docker version
docker compose version
```

## 3. Descargar y configurar el proyecto

Abrir PowerShell en Windows o Terminal en macOS y ejecutar:

```sh
git clone https://github.com/gpascu/TP_GPLC_entvi.git
cd TP_GPLC_entvi
```

Si se descargó el ZIP, descomprimirlo y abrir una terminal en la carpeta que contiene `compose.yaml`. Los comandos siguientes se ejecutan desde esa carpeta.

Crear el archivo `.env` a partir de `.env.example`.

Windows (PowerShell):

```powershell
Copy-Item .env.example .env
```

macOS (Terminal):

```sh
cp .env.example .env
```

Editar `.env` y reemplazar los marcadores de contraseña por valores locales. Por ejemplo, para el entorno académico:

```dotenv
TP_EVI_GPLC_DB_PASSWORD=CAMBIAR_ESTA_CLAVE
TP_EVI_GPLC_ROOT_PASSWORD=CAMBIAR_ESTA_CLAVE
TP_EVI_GPLC_BIND_IP=127.0.0.1
TP_EVI_GPLC_HTTP_PORT=8081
```

Reemplazar ambos `CAMBIAR_ESTA_CLAVE` antes de iniciar el proyecto. En las pruebas de laboratorio se utilizó `admin`, que no debe utilizarse en producción.

El puerto predeterminado de `.env.example` es 8080. En nuestro equipo Windows se utilizó 8081 porque el 8080 estaba ocupado. Si se elige otro puerto, cambiar también las URL de los comandos de este README.

Mantener `TP_EVI_GPLC_BIND_IP=127.0.0.1` para que la aplicación sea accesible únicamente desde el propio equipo. No subir el archivo `.env` a GitHub.

## 4. Construcción y arranque

```sh
docker compose up -d --build
docker compose ps
```

Compose descarga las imágenes necesarias y construye la imagen de la aplicación a partir de `app/Dockerfile`. La instalación de dependencias se realiza con `npm ci` y el archivo `package-lock.json`.

El primer arranque puede tardar más porque MySQL debe inicializar la base de datos. Los healthchecks y las dependencias de Compose permiten esperar a que cada servicio esté disponible antes de iniciar el siguiente.

Volver a ejecutar `docker compose ps` hasta que los tres servicios aparezcan como `healthy`.

Abrir en el navegador: http://127.0.0.1:8081

Para comprobar la conexión con la base de datos desde la terminal:

Windows:

```powershell
Invoke-RestMethod http://127.0.0.1:8081/api/health
```

macOS:

```sh
curl -i http://127.0.0.1:8081/api/health
```

La respuesta esperada es HTTP 200 con el siguiente contenido:

```json
{"estado":"ok","proyecto":"tpEVI_GPLC","base_datos":"conectada"}
```

## 5. Carga de datos y comprobación de funcionamiento

En una instalación nueva, MySQL ejecuta el archivo `db/init/01_tpEVI_GPLC_schema.sql`, que crea las cuatro tablas del sistema. La aplicación empieza sin registros. El archivo `02_tpEVI_GPLC_seed.sql` está incluido en el proyecto, pero no se monta en Compose y no se ejecuta automáticamente.

Para comprobar el funcionamiento sin cargar un respaldo previo, utilizar la interfaz web:

1. Crear un producto con SKU `DEMO-001`, nombre `Cajas de cartón`, categoría `Embalaje`, ubicación `Estante A1` y stock inicial de 30 unidades.
2. Registrar un ingreso de 10 unidades y un egreso de 5 unidades sobre ese producto. El stock final debe ser 35.
3. Crear una tarea de revisión de existencias asociada al producto y cambiar su estado de PENDIENTE a EN_PROCESO.
4. Consultar las pestañas Movimientos e Historial.

Si se parte de una base vacía y solo se realizan estas cinco operaciones de escritura, deben quedar un producto, una tarea, dos movimientos y cinco eventos de auditoría. El historial debe mostrar la creación del producto, el ingreso, el egreso, la creación de la tarea y su edición.

Estos datos son un ejemplo para verificar una instalación nueva. No tienen que coincidir con los conteos del informe si se realizaron otras operaciones.

## 6. API REST

Las consultas se realizan a través de Nginx en `http://127.0.0.1:8081`.

| Método | Ruta | Función |
| --- | --- | --- |
| GET | /api/health | Estado de la aplicación y conexión con MySQL |
| GET | /api/productos | Listar productos |
| POST | /api/productos | Crear producto |
| GET | /api/productos/:id | Consultar un producto |
| PUT | /api/productos/:id | Modificar producto |
| DELETE | /api/productos/:id | Eliminar producto |
| POST | /api/productos/:id/movimientos | Registrar ingreso o egreso de stock |
| GET | /api/tareas | Listar tareas |
| POST | /api/tareas | Crear tarea |
| GET | /api/tareas/:id | Consultar una tarea |
| PUT | /api/tareas/:id | Modificar tarea |
| DELETE | /api/tareas/:id | Eliminar tarea |
| GET | /api/movimientos | Consultar los últimos 100 movimientos |
| GET | /api/bitacora | Consultar los últimos 100 eventos de auditoría |

Ejemplos de consultas desde PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8081/api/productos
Invoke-RestMethod http://127.0.0.1:8081/api/tareas
Invoke-RestMethod http://127.0.0.1:8081/api/movimientos
Invoke-RestMethod http://127.0.0.1:8081/api/bitacora
```

En macOS:

```sh
curl http://127.0.0.1:8081/api/productos
curl http://127.0.0.1:8081/api/tareas
curl http://127.0.0.1:8081/api/movimientos
curl http://127.0.0.1:8081/api/bitacora
```

## 7. Consultas a MySQL y logs

Para entrar al cliente MySQL del contenedor (solicita la contraseña root configurada en `.env`):

```sh
docker exec -it tpEVI_GPLC_mysql mysql -u root -p tpEVI_GPLC
```

Una vez dentro, se pueden consultar las tablas y sus registros:

```sql
SHOW TABLES;
SELECT COUNT(*) FROM tpEVI_GPLC_productos;
SELECT COUNT(*) FROM tpEVI_GPLC_tareas;
SELECT COUNT(*) FROM tpEVI_GPLC_movimientos;
SELECT COUNT(*) FROM tpEVI_GPLC_bitacora;
SELECT * FROM tpEVI_GPLC_bitacora ORDER BY id DESC;
EXIT;
```

Para ver los registros de los servicios desde la terminal:

```sh
docker compose logs --tail 60 tpEVI_GPLC_nginx
docker compose logs --tail 60 tpEVI_GPLC_app
docker compose logs --tail 60 tpEVI_GPLC_mysql
```

Los logs de Nginx y Node.js permiten observar las solicitudes HTTP, sus estados y tiempos de respuesta. La bitácora de la aplicación se guarda aparte en MySQL y registra los cambios sobre productos, tareas y movimientos. En esta versión, Nginx y Node.js generan identificadores de solicitud distintos.

## 8. Persistencia de los datos

Después de cargar datos de prueba, anotar los conteos de las cuatro tablas. Ejecutar:

```sh
docker compose down
docker compose up -d
docker compose ps
```

Esperar nuevamente a que los tres servicios estén `healthy` y consultar los datos mediante la interfaz, la API o MySQL. Los registros deben conservarse porque el volumen de MySQL no se eliminó.

No utilizar `docker compose down -v` en esta comprobación. Esa opción elimina también el volumen del proyecto y sus datos.

## 9. Respaldo y restauración

El respaldo permite recuperar la información en otro entorno si se pierde el volumen original. No es lo mismo que conservar el volumen al recrear contenedores.

Crear la carpeta local de respaldos si no existe.

Windows:

```powershell
New-Item -ItemType Directory -Force backups
```

macOS:

```sh
mkdir -p backups
```

Generar el respaldo dentro del contenedor y copiarlo al equipo anfitrión. Se utiliza este procedimiento en ambos sistemas para evitar cambios de codificación al redirigir la salida de MySQL desde PowerShell.

```sh
docker exec tpEVI_GPLC_mysql sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysqldump -uroot --single-transaction --set-gtid-purged=OFF --skip-masking-policies tpEVI_GPLC > /tmp/tpEVI_GPLC_backup.sql'
docker cp tpEVI_GPLC_mysql:/tmp/tpEVI_GPLC_backup.sql backups/tpEVI_GPLC_backup.sql
```

Comprobar que ambos comandos terminen correctamente y que el archivo SQL no esté vacío. No subir el respaldo a GitHub.

Para verificar la recuperación, crear un volumen y un contenedor independientes. Elegir una contraseña local de laboratorio y sustituir `CLAVE_LOCAL_RESTAURACION` en el comando siguiente. Los nombres deben estar libres y el volumen debe ser nuevo para que la prueba corresponda a un entorno limpio.

```sh
docker volume create tpevi_gplc_restore_data
docker run -d --name tpEVI_GPLC_restore_test -e MYSQL_ROOT_PASSWORD=CLAVE_LOCAL_RESTAURACION -e MYSQL_DATABASE=tpEVI_GPLC -v tpevi_gplc_restore_data:/var/lib/mysql mysql:9
```

Esperar a que termine la inicialización. Se puede verificar con `docker logs tpEVI_GPLC_restore_test` y conectarse al cliente MySQL para comprobar que acepta consultas.

```sh
docker cp backups/tpEVI_GPLC_backup.sql tpEVI_GPLC_restore_test:/tmp/backup.sql
docker exec tpEVI_GPLC_restore_test sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot tpEVI_GPLC < /tmp/backup.sql'
docker exec -it tpEVI_GPLC_restore_test mysql -u root -p tpEVI_GPLC
```

Dentro del cliente MySQL, repetir las cuatro consultas `SELECT COUNT(*)` del apartado 7 y compararlas con las de la base de origen. Salir con `EXIT;`.

Una vez finalizada la comprobación, eliminar únicamente el entorno temporal:

```sh
docker rm -f tpEVI_GPLC_restore_test
docker volume rm tpevi_gplc_restore_data
```

El respaldo actual es manual y local. Si ocurre una falla, pueden perderse las operaciones realizadas después del último respaldo. Como mejora se podrían programar copias periódicas y almacenarlas fuera del equipo.

## 10. Seguridad y solución de problemas

La aplicación se ejecuta con el usuario `node`, sin privilegios root, con el sistema de archivos raíz de solo lectura y capacidades Linux restringidas. MySQL utiliza un usuario propio para la aplicación. Los servicios internos no publican puertos y Nginx se publica en loopback.

La aplicación está pensada para un entorno académico local. No dispone de autenticación ni HTTPS; no debe exponerse a Internet en esta configuración.

- Si el puerto está ocupado, modificar `TP_EVI_GPLC_HTTP_PORT` en `.env` y volver a ejecutar `docker compose up -d`.
- Si un servicio no alcanza el estado `healthy`, consultar `docker compose ps` y sus logs.
- Si se cambian las contraseñas de `.env` después de inicializar MySQL, los usuarios existentes en el volumen no se actualizan automáticamente. Mantener las credenciales originales o cambiarlas dentro de MySQL; no eliminar el volumen para solucionar el problema sin tener un respaldo.
- Si existen contenedores con los mismos nombres de una instalación anterior, comprobar primero a qué proyecto pertenecen. No iniciar dos copias simultáneas con los mismos nombres de contenedor.
- Si Docker no puede descargar una imagen, comprobar la conexión, la disponibilidad de la etiqueta y la compatibilidad con la arquitectura del equipo.

Para detener el proyecto conservando los datos:

```sh
docker compose down
```

Para volver a utilizarlo:

```sh
docker compose up -d
```

## 11. Reproducción en otro equipo

El proyecto se probó en Windows y fue replicado en macOS por la otra integrante del grupo. Las diferencias de puerto, arquitectura o versiones de Docker que se presenten se deben registrar en la bitácora del trabajo práctico.

Para comprobar la reproducción, clonar el repositorio en una carpeta nueva, crear el `.env` local, seguir los pasos de arranque y verificar la salud de los tres servicios, la interfaz y la persistencia. Registrar el sistema operativo, las versiones de Docker y Compose, el puerto utilizado y cualquier ajuste necesario. No se necesita copiar el `.env` ni el volumen de la primera computadora.

## 12. Archivos principales

```text
compose.yaml
.env.example
.gitignore
README.md
app/
    Dockerfile
    package.json
    package-lock.json
    src/server.js
    public/
db/init/
    01_tpEVI_GPLC_schema.sql
    02_tpEVI_GPLC_seed.sql
nginx/
    tpEVI_GPLC.conf
docs/
    dockerArquitectura.png
backups/                  (local, no versionar los respaldos)
```

## 13. BONUS: Botón de rescate 

El servicio `tpEVI_GPLC_rescate` automatiza el respaldo y la recuperación de la base de datos y verifica el resultado. No arranca con `docker compose up`: solo cuando se lo pide con el profile `rescate`.

Requisitos: el proyecto levantado (`docker compose up -d --build`) y algunos datos cargados desde la interfaz.

**1. Generar el respaldo.** Guarda `backups/tpEVI_GPLC_backup.sql` y los conteos de referencia:

    docker compose --profile rescate run --rm tpEVI_GPLC_rescate respaldar

Resultado esperado: el tamaño del archivo, su SHA-256 y los conteos (productos, tareas, movimientos y bitácora).

**2. Verificar que el respaldo se puede recuperar.** Lo restaura en un MySQL temporal dentro del propio contenedor, sin tocar el proyecto:

    docker compose --profile rescate run --rm tpEVI_GPLC_rescate verificar

Resultado esperado: `RESULTADO: OK, los conteos coinciden` y el tiempo en segundos.

**3. Recuperar los datos del proyecto.** Pide escribir `RESTAURAR`, verifica el respaldo, lo importa en MySQL y comprueba `/api/health` y los conteos:

    docker compose --profile rescate run --rm tpEVI_GPLC_rescate restaurar

Resultado esperado: `/api/health: OK` y `RESULTADO: OK`.

**Límites.** Los datos cargados después del último respaldo se pierden. La app sigue en ejecución durante la importación, porque el contenedor no tiene acceso a Docker. El respaldo queda en el mismo disco y no se sube a Git (`backups/` está en `.gitignore`).



El repositorio debe incluir los archivos necesarios para construir la aplicación, los scripts de inicialización, la configuración del proxy y el diagrama. No debe incluir el `.env` real, `node_modules` ni copias SQL con datos de trabajo. La regla `backups/*` del `.gitignore` excluye los archivos de esa carpeta; cualquier respaldo que quede fuera de ella, como `backup_antes.sql`, también debe excluirse antes de publicar.

## 14. BONUS: Dos réplicas, un servicio

Como ampliación de la arquitectura del proyecto se incorporó la posibilidad de ejecutar dos instancias del servicio Node.js detrás del proxy inverso Nginx, aplicando el concepto de escalado horizontal.

### 14.1 Modificaciones realizadas

- `compose.yaml`: se eliminó el atributo `container_name` del servicio `tpEVI_GPLC_app` para permitir que Docker Compose genere automáticamente nombres diferentes para cada réplica.
- `nginx/tpEVI_GPLC.conf`: se configuró la resolución dinámica de las direcciones IP de las réplicas mediante el DNS interno de Docker y el balanceo de carga mediante round-robin.
- Se incorporó la cabecera HTTP `X-tpEVI-Backend` para identificar la instancia que atiende cada solicitud.

No fue necesario modificar el código de la aplicación, el Dockerfile, el esquema de MySQL ni el script del botón de rescate.

### 14.2 Arquitectura

La arquitectura ampliada está compuesta por:

| Componente | Cantidad | Función |
| --- | --- | --- |
| Nginx | 1 | Proxy inverso y balanceador de carga |
| Node.js | 2 | Réplicas de la misma aplicación |
| MySQL | 1 | Base de datos compartida |
| Volumen MySQL | 1 | Almacenamiento persistente |
| Servicio de rescate | Bajo demanda | Respaldo, verificación y restauración |

Las dos réplicas utilizan la misma imagen, ejecutan el mismo código y acceden a una única base de datos MySQL mediante la red interna. Nginx continúa siendo el único servicio que publica un puerto en el anfitrión.

### 14.3 Preparación del entorno de prueba

Para las pruebas realizadas en Windows 11 se utiliza un proyecto Docker Compose independiente denominado `tpevi_gplc_replicas_win`, con el puerto HTTP 8083 y un volumen MySQL propio.

Configurar las siguientes variables en el archivo `.env` local, manteniendo las credenciales correspondientes al entorno de laboratorio:

```dotenv
TP_EVI_GPLC_BIND_IP=127.0.0.1
TP_EVI_GPLC_HTTP_PORT=8083
```

Antes de iniciar el proyecto, detener y retirar los contenedores de otras instalaciones que utilicen los mismos nombres fijos de MySQL y Nginx mediante `docker compose down`.

No utilizar `docker compose down -v`, ya que eliminaría los volúmenes persistentes.

### 14.4 Despliegue de las dos réplicas

Validar la configuración:

```sh
docker compose -p tpevi_gplc_replicas_win config -q
```

Construir y levantar los servicios:

```sh
docker compose -p tpevi_gplc_replicas_win up -d --build --scale tpEVI_GPLC_app=2
```

Comprobar el estado:

```sh
docker compose -p tpevi_gplc_replicas_win ps
```

Deben aparecer cuatro contenedores correspondientes a tres servicios lógicos:

- `tpEVI_GPLC_mysql`
- `tpEVI_GPLC_nginx`
- `tpevi_gplc_replicas_win-tpEVI_GPLC_app-1`
- `tpevi_gplc_replicas_win-tpEVI_GPLC_app-2`

Esperar hasta que todos estén en estado healthy.

La aplicación estará disponible en:

http://127.0.0.1:8083

### 14.5 Verificación de Nginx

Comprobar la sintaxis y la versión de Nginx:

```sh
docker compose -p tpevi_gplc_replicas_win exec tpEVI_GPLC_nginx nginx -t
docker compose -p tpevi_gplc_replicas_win exec tpEVI_GPLC_nginx nginx -v
```

Consultar el endpoint de salud desde PowerShell:

```powershell
curl.exe -i http://127.0.0.1:8083/api/health
```

La respuesta esperada es HTTP 200, con conexión a MySQL y la cabecera `X-tpEVI-Backend`, que identifica la dirección interna del servidor Node.js que atendió la solicitud.

### 14.6 Comprobación del balanceo de carga

Desde PowerShell, realizar diez solicitudes consecutivas:

```powershell
1..10 | ForEach-Object {
    $r = Invoke-WebRequest `
        -Uri "http://127.0.0.1:8083/api/health" `
        -UseBasicParsing

    [PSCustomObject]@{
        Solicitud = $_
        HTTP = [int]$r.StatusCode
        Backend = ($r.Headers["X-tpEVI-Backend"] -join ", ")
    }
}
```

Se espera obtener respuestas HTTP 200 procesadas por ambas réplicas.

Las direcciones IP de los contenedores son asignadas dinámicamente por Docker y pueden variar entre instalaciones.

### 14.7 Comprobación de la base de datos compartida

Crear un producto desde la interfaz web y consultar repetidamente el endpoint `/api/productos`.

```powershell
curl.exe -i http://127.0.0.1:8083/api/productos
```

Comprobar que ambas réplicas puedan consultar el mismo producto, independientemente de cuál haya procesado su creación.

### 14.8 Continuidad del servicio ante la caída de una réplica

Detener únicamente una instancia de Node.js:

```sh
docker stop tpevi_gplc_re