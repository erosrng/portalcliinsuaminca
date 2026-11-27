# Prompt para OpenCode — Pago en línea BBVA Provincial en portalcliinsuaminca

## Contexto

Este proyecto es el portal de clientes de INSUAMINCA (Angular 19). La pantalla
`src/app/pages/pagos-page/pagos-page.component.*` permite seleccionar facturas pendientes,
elegir moneda (hoy solo VES), método “Pago Móvil / Transferencia”, fecha, cuenta, monto,
referencia y comprobante; luego llama a:

- `POST {API_URLINTER}portalcli/revisagestion`
- `POST {API_URLINTER}portalcli/enviapago`

La API del ERP ya crea `gecli`, `itgecli` y `gecliprio`. Ahora se quiere agregar un método
nuevo: **Pago en línea BBVA Provincial**, usando el botón de pagos del banco.

## Objetivo

Agregar el método “Pago en línea BBVA Provincial” dentro de VES, sin romper el flujo manual
de “Pago Móvil / Transferencia”.

El cliente debe:

1. Seleccionar facturas (puede pagar total o parcial).
2. Ver el monto a pagar.
3. Elegir “Pago en línea BBVA Provincial”.
4. Ver el botón del banco.
5. Pagar en la pasarela.
6. Ver el estado: confirmado por el banco, en proceso o rechazado.

## Contrato de API del ERP (backend)

El backend se está implementando en el ERP. Si todavía no existe, crear un mock temporal
detrás de un flag `bbvaHabilitado` para desarrollar la UI.

### Crear orden y botón

`POST {API_URLINTER}portalcli/crear_boton_bbva`

Headers:

```http
X-Auth-Token: <token del authService>
```

FormData:

```text
codCli=<código del cliente>
facturas[0][tipo_doc]=FC
facturas[0][numero]=00001234
facturas[0][montoAPagar]=525.00
...
telefono=<opcional>
```

Respuesta esperada:

```json
{
  "status": true,
  "comprobante": "0000000000000001",
  "monto": "525.00",
  "params": {
    "url": "https://qaboton.provincial.com/VEBPPP/",
    "cedula": "V12345678",
    "monto": "525.00",
    "campo": "BTN|02411|04141234567",
    "factura": "0000000000000001",
    "descripcion": "PAGO FACTURAS INSUAMINCA",
    "apikey": "...",
    "firma": "...",
    "opcion": 1
  }
}
```

Reglas:

- El backend calcula la firma HMAC y el detalle de `ppago`/`dcambio`.
- El frontend **no** debe calcular la firma ni conocer el secreto.
- El frontend debe enviar el `montoAPagar` exacto por factura, no `saldo + difc`.
- El backend valida que la factura sea del cliente, que tenga saldo y que no esté en otra
  gestión abierta.

### Consultar estado

`POST {API_URLINTER}portalcli/estado_boton_bbva`

FormData:

```text
comprobante=0000000000000001
```

Respuesta:

```json
{
  "status": true,
  "estado": "PA",
  "referencia": "11690005036",
  "fecha_pago": "2026-11-21 10:15:00",
  "monto": 525.00,
  "verificado": "S",
  "mensaje": "Pago confirmado por el banco"
}
```

Estados: `GE` generada, `EP` en proceso, `PA` pagada, `RE` rechazada, `CA` cancelada,
`ER` error, `AN` anulada.

## Cambios en la UI

### 1. Nuevo método de pago

En `pagos-page.component.ts`:

- `tiposPago` para VES debe incluir:
  - `'Pago Móvil / Transferencia'` (actual)
  - `'Pago en línea BBVA Provincial'` (nuevo)

En `pagos-page.component.html`:

- Al seleccionar el nuevo método, ocultar:
  - fecha de pago,
  - selector de cuenta,
  - número de referencia,
  - comprobante.
- Mostrar:
  - un resumen de facturas seleccionadas y monto total,
  - un botón **“Generar botón de pago”**,
  - un `div` contenedor para el HTML del botón,
  - un botón **“Verificar pago”** después de generar.

### 2. Generación del botón

Al hacer clic en “Generar botón de pago”:

1. Validar que haya al menos una factura seleccionada con `montoAPagar > 0`.
2. Armar `FormData` con `codCli` y `facturas[i][tipo_doc|numero|montoAPagar]`.
3. Llamar a `crear_boton_bbva`.
4. Si `status === true`, construir un formulario POST directo a la pasarela con
   `parametro1..parametro5`, `apikey`, `firma` y `opcion`. No se usan los JS del
   banco.
5. Insertar el formulario en `#bbvaBotonWrapper` con un botón
   “Pagar con BBVA Provincial”:

```ts
const p = response.params;
const form = document.createElement('form');
form.method = 'post';
form.action = p.url;
form.target = '_self'; // BBVA bloquea iframe con frame-ancestors 'self'
const campos = {
  parametro1: p.cedula, parametro2: p.monto, parametro3: p.campo,
  parametro4: p.factura, parametro5: p.descripcion,
  apikey: p.apikey, firma: p.firma, opcion: String(p.opcion || 1),
};
// agregar inputs hidden y un botón submit
document.getElementById('bbvaBotonWrapper')!.appendChild(form);
```

6. Guardar `comprobante` en una propiedad del componente y en `localStorage`
   (`ultimoComprobanteBBVA`) para la página de retorno.

### 3. Estado del pago

- Después de generar el botón, mostrar “Verificar pago”.
- `verificarPagoBBVA()` llama a `estado_boton_bbva`.
- Si `estado === 'PA'`:
  - mostrar “Pago confirmado por el banco”,
  - recargar las facturas (`fetchPagos()`),
  - limpiar la selección.
- Si `estado === 'EP'`:
  - mostrar “Pago en proceso”,
  - permitir reintentar la consulta cada 5 segundos por 2 minutos.
- Si `estado === 'RE' | 'CA' | 'ER'`:
  - mostrar el mensaje y permitir intentar de nuevo.
- Si el cliente vuelve de la pasarela, leer `ultimoComprobanteBBVA` de `localStorage` y
  consultar el estado automáticamente.

### 4. Monto total y distribución (evitar 300.020)

El portal actualmente envía **la suma de `montoAPagar` por factura**. Si el cliente
selecciona facturas cuyos netos suman 300.020 y dice “voy a pagar 300.000”, el banco
va a cobrar 300.020, porque el backend no adivina el monto que el cliente quiere; recibe
la suma. No hay una comisión oculta ni un 20 extra: es la suma de lo que el portal envió.

Para que “pagar 300.000” sea exacto, agregar en el panel BBVA:

- Un campo **“Monto total a pagar”**.
- Por defecto, la suma de los netos de las facturas seleccionadas.
- Si el cliente escribe 300.000 y la suma seleccionada es 300.020, el portal debe:
  - mostrar la diferencia, y
  - enviar al backend `monto=300000` con las facturas seleccionadas **sin**
    `montoAPagar` (modo global), para que el backend distribuya en orden
    (primero las facturas completas y la última parcial), o
  - redistribuir en la UI y enviar `montoAPagar` por factura, con suma exacta 300.000.

Contrato recomendado para el servicio:

```ts
crearBoton(codCli, facturas, telefono?, montoTotal?, usarMontoGlobal?)
```

- Si `usarMontoGlobal` es `true`: enviar `monto` y **no** enviar
  `facturas[i][montoAPagar]`.
- Si `usarMontoGlobal` es `false`: enviar `montoAPagar` por factura y validar que
  la suma sea exactamente el total mostrado.
- El backend ya soporta ambos modos: `preparar_detalle()` distribuye el monto global
  en el orden de las facturas y aplica pronto pago solo a las que completa.

El ejemplo correcto de 300.000 en tres facturas es:

| Factura | Neto | Pago | Ppago | Difc | Resta neta |
|---|---:|---:|---:|---:|---:|
| A | 126.000 | 126.000 | 6.000 | 12.000 | 0 |
| B | 94.500 | 94.500 | 4.500 | 9.000 | 0 |
| C | 84.000 | 79.500 | 0 | 7.227,27 | 4.500 |

La suma de la columna **Pago** es **300.000**. La columna **Resta neta** (4.500) es lo
que queda debiendo en la factura C, no es parte de los 300.000. El total para dejar
las tres facturas en cero es 304.500 (300.000 ahora + 4.500 después); el pronto pago
total de las tres es 14.500 y ya está descontado en los netos.

### 5. Pago parcial

El usuario puede editar `montoAPagar` por factura. El frontend debe enviar **ese monto**,
no `saldo + difc`.

Corregir `registrarPago()`:

- Hoy envía `abono = saldo + difc` para todas las facturas; eso rompe el pago parcial.
- Enviar `facturas[i][montoAPagar]` y dejar que el backend calcule `ppago`/`dcambio`.
- Para `ndpendi='S'`, no enviar `difc`; el backend lo maneja.
- El total `montoACancelar` debe ser la suma de `montoAPagar`.

### 6. Historial de pagos

Si la API devuelve `verificado`, `origen` o `refbanco` en `historial_pagos`:

- Mostrar “Confirmado por el banco” cuando `verificado === 'S'`.
- Mostrar “Pendiente” cuando `verificado !== 'S'`.
- Mostrar la referencia del banco (`refbanco`) si existe.

## Estilo y restricciones

- Mantener el estilo actual (Angular Material, Swal, Bootstrap).
- Usar `authService.getToken()` y `HttpHeaders({ 'X-Auth-Token': token })`.
- Usar `API_URLINTER` de `src/app/app.config.ts`.
- No poner el secreto del banco en el frontend.
- No romper el flujo manual existente.
- Manejar errores HTTP con mensajes claros.
- Evitar `any` innecesario; seguir los tipos existentes.
- Si el backend aún no está listo, usar un mock local detrás de `bbvaHabilitado` y dejar
  el código listo para cambiar la URL.

## Pruebas

1. Pago total con una factura.
2. Pago parcial de una factura (editar `montoAPagar`).
3. Pago de varias facturas, una parcial y otra total.
4. Cliente con `ndpendi='S'`.
5. Cliente con pronto pago y diferencia cambiaria.
6. Pago rechazado/cancelado.
7. Pago en proceso (`EP`) y reintento de consulta.
8. Regreso de la pasarela y consulta automática por `localStorage`.
9. Flujo manual “Pago Móvil / Transferencia” sigue funcionando.

## Entregables

- `pagos-page.component.ts` y `.html` modificados.
- Servicio o métodos para `crear_boton_bbva` y `estado_boton_bbva`.
- Ajuste de `registrarPago()` para pagos parciales.
- Ajuste de `historial-pagos` si aplica.
- README breve del flujo y de las variables/configuración.
