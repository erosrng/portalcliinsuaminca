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

- el `comprobante` de 16 dígitos que el banco exige como `parametro4`;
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

**Seguridad:** la firma HMAC, el `apikey` y el secreto del banco se calculan y
viven únicamente en el ERP. El frontend solo reenvía los parámetros que devuelve
el backend. El monto que se envía por factura es el `montoAPagar` exacto
(no `saldo + difc`).

## Configuración

La configuración está en `src/app/services/bbva-provincial.service.ts`:

```ts
export const BBVA_CONFIG = {
  bbvaHabilitado: true,   // muestra u oculta el método en la UI
  bbvaUsarMock: false,    // true = respuestas simuladas sin backend
  rutaCrearBoton: 'portalcli/crear_boton_bbva',
  rutaEstadoBoton: 'portalcli/estado_boton_bbva',
};
```

- **Backend listo:** `bbvaUsarMock: false` y `bbvaHabilitado: true`.
- **Desarrollo sin backend:** `bbvaUsarMock: true`. El mock devuelve primero
  `EP` y en la segunda consulta `PA`; en pantalla aparece un botón local
  “Simular pago BBVA (modo prueba)”.
- **Método deshabilitado:** `bbvaHabilitado: false`; el resto del flujo manual
  sigue funcionando igual.

En el ERP, las credenciales y URLs del banco se administran desde la tabla
`valores` (grupo `BBVA`), sin archivos de configuración adicionales:

```text
BBVA_APIKEY
BBVA_SECRETO
BBVA_URL_BOTON
BBVA_URL_CONSULTA
```

La librería `Bbva_provincial.php` las lee directamente. Si no existen, las crea
vacías para que se puedan completar desde el módulo de Valores del ERP.

## Botón sin JavaScript del banco

El portal no carga `bbvaprovincial.js` ni `BotonBBVAProvincial.js`. El backend
calcula la firma HMAC y entrega estos parámetros:

```text
parametro1  cédula
parametro2  monto
parametro3  campo dinámico
parametro4  comprobante de 16 dígitos
parametro5  descripción
apikey
firma
opcion
```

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

Si `historial_pagos` devuelve `verificado`, `origen` o `refbanco`:

- `verificado === 'S'` muestra **Confirmado por el banco**.
- Cualquier otro valor muestra **Pendiente**.
- `refbanco` se muestra como referencia del banco.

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
