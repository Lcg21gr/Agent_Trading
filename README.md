# API de WhatsApp para números y grupos

Servicio HTTP de Node.js que envía texto desde una cuenta vinculada. Permite consultar los grupos existentes de esa cuenta y elegir uno por su identificador. Todas las rutas requieren la cabecera `X-API-Key`.

[whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) es un cliente no oficial que usa WhatsApp Web. El proyecto advierte sobre el riesgo de bloqueo de la cuenta. Los cambios de WhatsApp Web también pueden interrumpir el servicio. Usa una cuenta autorizada y escribe solo a destinatarios que acepten los mensajes.

## Producción en Hostinger y Postman

Importa [WhatsApp.postman_collection.json](postman/WhatsApp.postman_collection.json) en Postman. La colección apunta a `https://talentouniversal.online`. Configura las variables `apiKey` y `qrKey` como valores privados y no exportes secretos. Consulta cada petición por separado.

1. **Estado de WhatsApp** consulta `GET /v1/status` con `apiKey`. Si devuelve `ready`, continúa con el paso 3.
2. **Vincular por QR** llama a `GET /v1/qr` con `qrKey` en la cabecera `X-API-Key`. Escanea el PNG de la respuesta en WhatsApp → Dispositivos vinculados → Vincular un dispositivo. Si caduca, pulsa **Send** de nuevo. El código se renueva cada 30 segundos. Un `409 ALREADY_LINKED` indica que ya se vinculó. Espera a que el estado sea `ready`. No guardes el QR en ejemplos ni compartas el historial de esta petición.
3. **Ver mis grupos** usa `GET /v1/groups`. Elige el grupo por nombre y copia su `id` completo a `groupId`. Revisa que `readOnly` sea `false`.
4. **Enviar al grupo** requiere `sendTo` con el valor literal `groupId`, el ID en `groupId` y el texto en `message`. **Enviar a un número** requiere `sendTo` con el valor literal `number` y el número en `number`. Para los dos envíos usa `apiKey`. Pulsa **Send** solo en la petición elegida. Vacía `sendTo` después.
5. Para repetir una misma petición de forma controlada, fija `idempotencyKey` antes del primer envío y conserva el valor para el reintento. Si se deja vacía, la colección importable crea una clave diferente al pulsar **Send**.

El modo servidor usa [Baileys](https://baileys.wiki/introduction), un cliente no oficial que se conecta mediante WebSocket saliente. Existe riesgo de bloqueo y de incompatibilidad con cambios de WhatsApp. Emplea una conexión por perfil y una instancia por dominio. Se requiere Node.js 22.13 o posterior con `node:sqlite`, almacenamiento privado persistente en `~/.whatsapp-api/session.sqlite` y HTTPS. La sesión del servidor se vincula por separado de la del Mac. La clave de vinculación nunca permite enviar mensajes. Al desvincular el dispositivo desde el teléfono hay que repetir el paso 2.

Configura la aplicación con la entrada `src/server.js`, compilación `npm run build`, arranque `npm start` y el puerto asignado por el alojamiento. La variable de entorno `WA_KEY_HASHES` activa el modo servidor. Debe contener dos valores SHA-256 hexadecimales en minúsculas separados por un punto, primero el de `apiKey` y después el de `qrKey`. Genera cada clave con 32 bytes aleatorios en hexadecimal y calcula el hash sobre su texto sin salto de línea. Nunca coloques las claves ni el perfil en Git. El alojamiento puede reiniciar el proceso y no garantiza la continuidad de la conexión. Comprueba el estado tras cada despliegue. Si el almacenamiento no persiste, vuelve a vincular el dispositivo.

### Primera petición tras un periodo de inactividad

Al arrancar el proceso, la API recupera la sesión guardada. Si está arrancando o reconectándose, `GET /v1/groups` y `POST /v1/messages` esperan hasta 15 segundos antes de consultar WhatsApp. Puedes hacer la petición directamente. `GET /v1/status` responde de inmediato.

Si recibes `503 WHATSAPP_NOT_READY`, el envío no se inició ni quedó en cola. Consulta el estado. Con `qr_required`, vincula el dispositivo. Con `ready`, puedes repetir la petición con su misma clave de idempotencia. No repitas automáticamente un envío cuyo resultado sea `SEND_UNCERTAIN`.

## Inicio local en el Mac

Requiere Node.js 22.13 o posterior, npm, Chrome o Chromium y almacenamiento persistente. En macOS puedes abrir **Iniciar WhatsApp.command** con doble clic. El lanzador instala las dependencias si faltan y abre una terminal con espacio para el QR. Si prefieres la línea de comandos, ejecuta desde la raíz del repositorio en una terminal privada.

```sh
npm ci
npm run setup
npm start
```

- `npm run setup` genera una clave aleatoria de 32 bytes en `.env`, con permisos `0600`. Si el archivo ya existe, lo conserva. En ese caso, configura `API_KEY` con una clave exclusiva de 32 a 128 caracteres alfanuméricos o `._~-`. El puerto predeterminado es `3100`.
- En macOS se detecta Google Chrome en Aplicaciones. Si ya está instalado, puedes usar `PUPPETEER_SKIP_DOWNLOAD=true npm ci`. En otro entorno puedes definir `CHROME_PATH` con la ruta absoluta del ejecutable o dejar que Puppeteer instale su navegador.
- Escanea el QR que aparece en la terminal desde **WhatsApp → Dispositivos vinculados → Vincular un dispositivo**. Espera a que indique que está listo. En modo local el QR solo se muestra en una terminal interactiva.
- Mantén el proceso activo. La sesión se guarda en `.wwebjs_auth/` y se reutiliza al reiniciar. Para revocar el acceso, desvincula el dispositivo en WhatsApp. Si la sesión queda desconectada, reinicia el servicio con `npm start`.

## Cómo obtener el ID de un grupo existente

En otra terminal, en la misma carpeta, ejecuta `npm run groups`. La consulta usa la clave de `.env` y muestra nombre, `groupId` y estado de solo lectura. Si hay nombres repetidos, comprueba el grupo antes de enviar. El número vinculado debe pertenecer al grupo y tener permiso para escribir.

Desde otro cliente, utiliza `GET /v1/groups` con la misma cabecera. Copia el campo `id` completo de la respuesta, incluido `@g.us`, en el campo `groupId` del envío. Este es un ejemplo ficticio.

```json
{
  "groups": [
    {"id": "120363123456789012@g.us", "name": "Equipo", "readOnly": false}
  ]
}
```

## Enviar un mensaje

```http
POST /v1/messages HTTP/1.1
Host: 127.0.0.1:3100
X-API-Key: <clave privada>
Content-Type: application/json
Idempotency-Key: <identificador único del envío>
```

El JSON debe contener `message` y exactamente uno de los dos destinos. Sustituye los ejemplos por datos autorizados.

**Grupo**

```json
{"groupId":"120363123456789012@g.us","message":"Hola, equipo"}
```

**Persona**

```json
{"number":"+573001234567","message":"Hola"}
```

El número se envía como texto con código de país, de 8 a 15 dígitos, con `+` opcional y sin espacios. El mensaje admite de 1 a 4096 caracteres, con algún carácter distinto de espacio. El cuerpo admite hasta 32 KiB. No se aceptan enlaces de invitación, listas de destinos ni campos adicionales.

**Ejemplo con curl**. Guarda el JSON elegido en un archivo privado fuera del repositorio. Este comando realiza un envío cuando lo ejecutas. La clave se lee desde el archivo generado por `npm run setup` sin escribirla en el historial del terminal. Ajusta el puerto si lo cambiaste.

```sh
ID_ENVIO="$(uuidgen)"
sed -n 's/^API_KEY=/X-API-Key: /p' .env | curl -sS http://127.0.0.1:3100/v1/messages \
  --header @- \
  --header 'Content-Type: application/json' \
  --header "Idempotency-Key: $ID_ENVIO" \
  --data-binary @"$HOME/mensaje.json"
```

## Respuestas y reintentos

| Petición | Respuesta esperada |
| --- | --- |
| `GET /v1/status` | `200` con el estado de la sesión. Espera `ready` antes de enviar. |
| `GET /v1/groups` | `200` con los grupos visibles. Se omiten participantes y mensajes. |
| `POST /v1/messages` | `202` con `{"status":"accepted","messageId":"..."}`. Indica aceptación del cliente. La entrega y la lectura quedan sin confirmar. |

La cabecera opcional `Idempotency-Key` acepta entre 8 y 128 caracteres alfanuméricos o `._:-`. Genera una para cada envío nuevo y conserva la misma para cualquier reintento del mismo JSON. El proceso guarda el resultado en memoria durante 10 minutos, incluidos los envíos inciertos. Reiniciar el proceso o dejar que expire la clave elimina la protección. Sin clave, cada petición válida puede generar un mensaje nuevo.

- `400`, `413` o `415` indican campos, tamaño o formato incorrectos.
- `401` indica una clave ausente o incorrecta. `403` indica un grupo de solo lectura. `404` puede indicar un destino inexistente.
- `409` indica que se reutilizó una clave de idempotencia con otro contenido.
- `429` indica que se superaron las 30 solicitudes autenticadas por minuto y proceso. Respeta `Retry-After`.
- `503` indica que la sesión aún no está lista. Ante `502` o `504` con `SEND_UNCERTAIN`, revisa el chat antes de decidir si repites la operación. El servicio no reenvía automáticamente.

## Operación y privacidad

El modo local escucha en `127.0.0.1` y usa Chrome. En modo servidor usa un proxy HTTPS con control de acceso y límites de tráfico. Mantén privados `.env`, `.wwebjs_auth/`, `~/.whatsapp-api/` y el QR. No pongas claves en URLs, código del navegador ni colecciones compartidas.

## Pruebas y contrato

El [contrato OpenAPI](docs/openapi.json) describe las rutas. La [colección de Postman](postman/collections/WhatsApp%20API) se generó a partir del contrato y se adaptó para proteger los envíos. Define `baseUrl` y `apiKey` en un entorno privado. Por defecto solo se hacen consultas. Para enviar, configura `sendTo` como `number` o `groupId`, la variable de destino correspondiente, `message` e `idempotencyKey`. Vuelve a dejar `sendTo` vacío al terminar.

```sh
npm run build
npm test
npm audit --omit=dev --omit=optional
npm run test:postman
npm run test:postman -- postman/WhatsApp.postman_collection.json
```

Las pruebas HTTP y de Postman usan un cliente simulado y puertos locales efímeros. La última requiere Postman CLI. Ninguna utiliza tu sesión. El proyecto usa `LocalAuth`, omite las dependencias opcionales de `RemoteAuth` y fija Puppeteer 26.3.0 para evitar dependencias vulnerables. Al actualizar WhatsApp Web o Puppeteer, comprueba la vinculación y el cierre de Chrome además de las pruebas simuladas.
