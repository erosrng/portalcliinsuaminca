# Pago en línea BBVA Provincial

Método de pago en bolívares (VES) que muestra el botón oficial de BBVA Provincial
dentro del portal de clientes. Convive con el flujo manual existente
“Pago Movil / Transferencia”, que no se modifica.

## Despliegue mínimo

En el servidor solo hay que agregar **un archivo PHP**:

```text
system/application/controllers/finanzas/Bbva_provincial.php
```

Las credenciales se cargan desde la tabla `valores` del ERP, no desde un archivo:

```text
BBVA_APIKEY
BBVA_SECRETO
BBVA_URL_BOTON
BBVA_URL_CONSULTA
```

El portal **no usa los JavaScript del banco**. Con los parámetros firmados que
devuelve el ERP, el frontend construye un formulario POST directo a la pasarela
de BBVA. No hay que subir `bbvaprovincial.js`, `BotonBBVAProvincial.js` ni
ninguna carpeta `assets/bbva/`.

No se necesitan `config/bbva.php`, `bbva_config.php` ni carpetas de prueba para
que el botón funcione. El banco de pruebas `assets/bbva_test/` es opcional y se
puede eliminar cuando termine la integración.

## Flujo para el cliente

1. Selecciona la moneda **Bolívares** y el método **Pago en línea BBVA Provincial**.
2. El portal carga las facturas pendientes con la fecha del día (la fecha no se
   muestra porque la pasarela cobra en el momento).
3. Marca una o varias facturas. El monto se toma completo por factura y puede
   editarse para pagos parciales (monto total o parcial).
4. Pulsa el botón principal **Botón de Pagos BBVA Provincial**. Ese único botón genera la orden y abre la pasarela.
5. El ERP crea la **orden** (`bpago` / `ibpago`) y devuelve los parámetros del
   botón. Cuando el banco confirma, recién ahí crea `gecli` / `itgecli` /
   `gecliprio`. El frontend construye un formulario POST con la firma y lo abre
   en `#bbvaBotonWrapper`.
6. El cliente paga en la pasarela del banco.
7. Al volver, el portal lee `localStorage.ultimoComprobanteBBVA` y consulta el
   estado automáticamente. También puede pulsar **Verificar pago**.
   - `PA`: pago confirmado, se recargan las facturas y se limpia la selección.
   - `EP`: se reintenta cada 5 segundos durante 2 minutos.
   - `RE`, `CA`, `ER`, `AN`: se muestra el motivo y se puede generar un nuevo botón.

## Qué es `bpago` y por qué existe

`bpago` es la **orden de pago** que se crea cuando el cliente genera el botón,
antes de pagar. Guarda:

- el `comprobante` de 11 caracteres que usa el banco para el botón y la
  consulta;
- el cliente, cédula, teléfono, monto, moneda y tasa;
- el campo dinámico (`parametro3`) y la descripción (`parametro5`);
- el estado (`GE`, `EP`, `PA`, `RE`, `CA`, `ER`, `AN`);
- la referencia del banco, la fecha de pago, la respuesta y la firma;
- el `idgecli` cuando el banco confirma y se crea la gestión.

`ibpago` guarda el detalle de facturas de esa orden (monto, `ppago`, `dcambio`,
`preabono`). `bpagolog` guarda el request/response del banco.

No es una tabla contable ni reemplaza a `gecli`. Es la orden previa: si se creara
una `gecli` por cada intento, los pagos abandonados quedarían abiertos y
bloquearían las facturas en `revisagestion`. La `gecli` se crea **solo cuando el
banco confirma** y sigue el flujo normal `gecli` → `smov`/`bmov` → `becu`.

## Monto total y el caso 300.000 / 300.020

El portal envía **la suma de `montoAPagar` por factura**. Si el cliente selecciona
facturas cuyos netos suman 300.020 y dice “pagar 300.000”, el banco cobra 300.020,
porque el backend recibe la suma. No hay una comisión oculta ni un 20 extra: es la
suma de los montos seleccionados.

Para pagar exactamente 300.000 hay dos caminos:

1. **Editar la última factura** para que la suma de `montoAPagar` sea 300.000.
2. **Monto total global** (recomendado): agregar un campo “Monto total a pagar”,
   enviar `monto=300000` y las facturas seleccionadas **sin** `montoAPagar`. El
   backend distribuye en orden: completa las primeras facturas y deja la última
   parcial.

Ejemplo correcto de 300.000 en tres facturas:

| Factura | Neto | Pago | Ppago | Difc | Resta neta |
|---|---:|---:|---:|---:|---:|
| A | 126.000 | 126.000 | 6.000 | 12.000 | 0 |
| B | 94.500 | 94.500 | 4.500 | 9.000 | 0 |
| C | 84.000 | 79.500 | 0 | 7.227,27 | 4.500 |

La suma de **Pago** es 300.000. La **Resta neta** de 4.500 es lo que queda debiendo
en C, no es parte del pago. El total para dejar las tres facturas en cero es
304.500 (300.000 ahora + 4.500 después); el pronto pago total de las tres es
14.500 y ya está descontado en los netos.

## Endpoints usados

| Acción | Endpoint | Envío |
| --- | --- | --- |
| Crear orden y parámetros del botón | `POST {API_URLINTER}portalcli/crear_boton_bbva` | `codCli`, `facturas[i][tipo_doc]`, `facturas[i][numero]`, `facturas[i][montoAPagar]` (modo por factura) o `monto` global, `telefono` opcional |
| Consultar estado | `POST {API_URLINTER}portalcli/estado_boton_bbva` | `comprobante` |

Ambas peticiones llevan el header `X-Auth-Token` con `authService.getToken()`.

**Seguridad:** la firma HMAC y el `BBVA_SECRETO` se calculan y viven únicamente
en el ERP. El `BBVA_APIKEY` sí se reenvía al formulario del banco porque el
protocolo del botón lo exige. El frontend no calcula firmas ni conoce el
secreto. El monto que se envía por factura es el `montoAPagar` exacto
(no `saldo + difc`).

## Configuración

El método se habilita por entorno, no con un valor fijo en el servicio:

```ts
// src/environments/environment.ts (build por defecto)
// Activo en este checkout para que la opción aparezca en el portal local.
// Para ocultar BBVA en un release, cambiar a false.
export const environment = {
  production: false,
  bbvaHabilitado: true,
};

// src/environments/environment.practice.ts (build de práctica)
export const environment = {
  production: false,
  bbvaHabilitado: true,
};
```

`src/app/services/bbva-provincial.service.ts` toma el flag de `environment`:

```ts
export const BBVA_CONFIG = {
  bbvaHabilitado: environment.bbvaHabilitado,
  bbvaUsarMock: false,
  rutaCrearBoton: 'portalcli/crear_boton_bbva',
  rutaEstadoBoton: 'portalcli/estado_boton_bbva',
};
```

Compilación:

```bash
npx ng build                            # build por defecto: BBVA visible
npx ng build --configuration practice   # práctica: BBVA visible
```

Para ocultar BBVA en un release, cambiar `environment.ts` a
`bbvaHabilitado: false` y volver a compilar.

Con Docker:

```bash
docker build -t portal-produccion .
docker build --build-arg BUILD_CONFIGURATION=practice -t portal-practica .
```

- **Backend listo:** `bbvaUsarMock: false` y `bbvaHabilitado: true`.
- **Desarrollo sin backend:** `bbvaUsarMock: true`. El mock devuelve primero
  `EP` y en la segunda consulta `PA`; en pantalla aparece un botón local
  “Simular pago BBVA (modo prueba)”.
- **Método deshabilitado:** cambiar `environment.ts` a
  `bbvaHabilitado: false` y recompilar; el resto del flujo manual sigue igual.

En el ERP, las credenciales y URLs del banco se administran desde la tabla
`valores` (grupo `BBVA`), sin archivos de configuración adicionales:

```text
BBVA_APIKEY
BBVA_SECRETO
BBVA_URL_BOTON
BBVA_URL_CONSULTA
```

La librería `Bbva_provincial.php` las lee directamente de `valores`. Si no
existen, las crea vacías para que se puedan completar desde el módulo de Valores
del ERP. No se carga `assets/bbva_test/bbva_config.php`: las credenciales no
deben vivir en el webroot.

## Seguridad

- El `BBVA_SECRETO` nunca se envía al navegador ni se escribe en logs.
- `BBVA_APIKEY` sí viaja en el formulario del botón porque el banco lo exige;
  no es un secreto criptográfico, pero se trata como dato sensible.
- `bpagolog` guarda el request de consulta con `apiKey` y `firma` redactados.
- `api/valores/get` está bloqueado para que un cliente autenticado no pueda
  leer la tabla `valores` por el endpoint genérico.
- `assets/bbva_test/` queda bloqueado por `.htaccess`; se recomienda eliminarlo
  después de la puesta en marcha.
- Los endpoints `crear_boton_bbva`, `estado_boton_bbva` e `historial_pagos`
  validan que el `codCli` pertenezca al cliente autenticado o a su grupo.

### Interruptores iniciales

Para las primeras pruebas dejar:

```text
BBVA_AUTO_CIERRE  = N
BBVA_BECU_VIRTUAL = N
```

Así el pago crea `gecli`/`itgecli`/`gecliprio` y se cierra manualmente, sin
crear una fila virtual en `becu`. Si más adelante se quiere cierre automático,
probar primero el cierre manual y luego poner ambos en `S`; `auto_cierre()`
exige una fila de `becu` y falla si `BBVA_BECU_VIRTUAL = N`.

## Botón sin JavaScript del banco

El portal no carga `bbvaprovincial.js` ni `BotonBBVAProvincial.js`. El backend
calcula la firma HMAC y entrega estos parámetros:

```text
parametro1  cédula
parametro2  monto
parametro3  campo dinámico
parametro4  comprobante de 11 caracteres (mismo valor para botón y consulta)
parametro5  descripción
apikey
firma
```

El `1` del ejemplo del banco es el argumento `opcion` de `btp10271_boton`,
no un campo del formulario POST.

También se envían los alias explícitos `cedula`, `comprobante` (máximo 11) y
`monto`, que es el contrato que confirmó el banco para el botón.

El frontend arma un `<form method="post" action="{url}">` con esos valores y un
botón con el estilo del instructivo de BBVA: fondo `#004481`, texto blanco
“Botón de Pagos BBVA Provincial”. El panel incluye el logo de Provincial y un
stepper visual: Orden → Pago → Confirmado.

BBVA no permite incrustar su pasarela en otro sitio: envía
`Content-Security-Policy: frame-ancestors 'self'`. Por eso el botón principal
genera la orden y abre la pasarela en una **ventana emergente (popup)**, que es
el modo soportado por el banco. Al cerrar el popup, el portal consulta el estado
automáticamente.

Esto elimina los dos archivos JS y el error “No se encontró el recurso del
banco”. Si el banco cambiara el formato del formulario, habría que ajustar los
nombres de los campos en `dibujarBotonBBVA()`.

## Regreso desde la pasarela

El comprobante se guarda en `localStorage` con la clave
`ultimoComprobanteBBVA`. También se guarda el código del cliente en
`ultimoComprobanteBBVACli` para no mostrar el estado de un cliente distinto al
cambiar de farmacia dentro del portal. El portal consulta el estado al cargar la
página.

Si el banco permite configurar la URL de retorno, se recomienda volver a:

```text
/pagos
```

No es necesario agregar parámetros: el comprobante se recupera de
`localStorage`. Si el usuario cierra el navegador, el pago queda registrado en
el ERP y puede conciliarse desde el historial.

## Ajustes al flujo manual

- El cliente indica un **monto global** en “Monto que va a pagar”.
- El frontend lo distribuye automáticamente entre las facturas seleccionadas, en
  el orden en que las marca, capando cada factura a su neto.
- El desglose por factura es informativo (solo lectura); si el cliente quiere
  pagar menos, cambia el monto global y se redistribuye.
- `registrarPago()` envía `facturas[i][montoAPagar]` (monto distribuido) y también
  `facturas[i][abono]` (bruto legado = `montoAPagar + ppago`) para mantener
  compatibilidad con la API actual.
- El backend recalcula `ppago`/`dcambio` desde `smov`. Con `ndpendi = 'S'` se
  guardan como referencia en `itgecli`, pero no se aplican al `preabono`. El
  flujo interno original de Proteo aplica solo `preabono` para `ndpendi`.
- Si el frontend anterior no envía `montoAPagar`, el API distribuye el campo
  `monto` (total global) en el orden de las facturas y omite las que quedan en 0.
- El total `montoACancelar` es la suma de los montos asignados.
- La vista **“Ver lo que se enviará al API”** muestra el desglose exacto.

> El diagnóstico completo del error de saldo por doble conteo de pronto pago y
> el parche de `api_enviapago` están en
> [`PATCH_ENVIAPAGO_PREABONO.md`](./PATCH_ENVIAPAGO_PREABONO.md).

## Historial de pagos

`historial_pagos` devuelve:

- `verificado`: `S` si el banco confirmó el pago.
- `origen`: `BTN` para el botón BBVA, `WEB` para pagos manuales del portal.
- `refbanco`: referencia del banco tomada de `bpago.referencia`.

En la tabla, el badge “Confirmado por el banco” se muestra solo para pagos con
`origen = 'BTN'` o con `refbanco`; los pagos manuales conservan su estado
`Pendiente/Conciliado` normal.

## Pruebas sugeridas

1. Pago total de una factura.
2. Pago parcial editando el monto de una factura.
3. Varias facturas: una parcial y una total.
4. Cliente con `ndpendi = 'S'`.
5. Cliente con pronto pago y diferencia cambiaria.
6. Pago rechazado / cancelado.
7. Pago en proceso (`EP`) y reintentos automáticos.
8. Regreso de la pasarela con consulta automática desde `localStorage`.
9. Flujo manual “Pago Movil / Transferencia” intacto.

## Solución de problemas

### “No se pudo generar el botón de pago… (HTTP 200)”

El ERP devolvió HTML en lugar de JSON. Normalmente significa que falta la
librería en el servidor:

```text
system/application/controllers/finanzas/Bbva_provincial.php
```

Verificar también que `BBVA_APIKEY` y `BBVA_SECRETO` estén cargados en la tabla
`valores` (grupo `BBVA`). El servidor de práctica necesita la librería y esos
valores; el de producción ya los tiene.

### El portal abre la pasarela pero el banco rechaza la firma

Revisar que `BBVA_APIKEY` y `BBVA_SECRETO` sean los del ambiente correcto
(Calidad o Producción), que no tengan espacios al final y que las URLs
`BBVA_URL_BOTON` / `BBVA_URL_CONSULTA` correspondan al mismo ambiente.

### El botón del banco responde HTTP 403 “Algo salió mal”

La URL del botón (`BBVA_URL_BOTON`) puede estar restringida por IP o por
sesión de comercio. Síntoma típico: la consulta (`BBVA_URL_CONSULTA`) responde
`Data no encontrada` con la firma correcta, pero un GET o POST al botón devuelve
403 con la IP del servidor. Hay que pedir a BBVA que autorice la IP del servidor
de práctica/producción y probar desde un navegador autorizado. No es un error de
firma si la consulta funciona.

### La API de consulta responde “Data no encontrada”

Es normal si el comprobante todavía no fue pagado. La API de QA responde; el
portal debe seguir consultando hasta que el banco devuelva `estatus = 0`.

### BBVA bloquea la pasarela dentro del portal

Es normal. BBVA envía `Content-Security-Policy: frame-ancestors 'self'`, así que
ningún portal puede mostrar su página dentro de un iframe. El botón principal
abre la pasarela en un popup, que es el modo soportado por el banco. Si el popup
no abre, permitir ventanas emergentes para el portal.
Si el banco devuelve un error de acceso, revisar la IP autorizada para Calidad
y las URLs de redirección configuradas en el banco.

### El estado se queda en “GE”

Es normal mientras el cliente no pague. El portal consulta cada 5 segundos.
Si después de pagar sigue en `GE`, el servidor de práctica no está consultando
al banco en `api_estado_boton_bbva` o no tiene configurado el callback. En
producción esa consulta automática ya está incorporada.
