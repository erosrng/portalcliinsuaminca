# Diagnóstico y parche: doble conteo de pronto pago / `preabono` en `enviapago`

> **Aplicado el 2026-11-26** en
> `/srv/www/htdocs/insuaminca/system/application/controllers/api.php`.
> Backup: `api.php.bak-20261126-090954`.
> También se ajustó el backend del botón BBVA del portal:
> `system/application/controllers/finanzas/Bbva_provincial.php`
> (backup `Bbva_provincial.php.bak-20261126-124808`).
>
> `smov.php`, `geclicob.php`, `gecli.php`, `view_ccli.php` y `view_pccli.php`
> **no se modifican**: se conserva el flujo interno original de Proteo.
>
> Validación: `php -l` sin errores en `api.php` y `Bbva_provincial.php`;
> `npx ng build` sin errores.

## 1. Conclusión corta

> **Regla de negocio confirmada (2026-11-26):** los clientes con
> `ndpendi = 'S'` **no aplican pronto pago ni diferencia cambiaria**.
> Para ellos: `ppago` y `dcambio` se guardan como referencia, pero no se
> aplican; `preabono` es el saldo (o la parte que el cliente pague).

El error original venía de `api_enviapago`, en la rama especial para clientes
con `ndpendi = 'S'`, que **sumaba el pronto pago (`ppago`)**:

```php
// Incorrecto (versión anterior)
$itabono = $abono - $ppago;
if ($cliente['ndpendi'] == 'S') {
    $itabono = $abono - $difc + $ppago; // <-- sumaba ppago
}
```

Luego, al cerrar la gestión, el `preabono` guardado ya venía inflado y
`chabono()` lo comparaba contra el saldo, bloqueando el pago.

La corrección final para `ndpendi = 'S'` es **no calcular ni aplicar** esos
conceptos:

```php
$esNdp = ($cliente['ndpendi'] == 'S');

// Se calculan y guardan como referencia; para ndpendi no se aplican.
$ppagoFull = round($this->datasis->calppago($row['id'], $fbanco_db), 2);
$difcFull  = round($this->datasis->caldifc($row['id'], $fbanco_db, $ppagoFull), 2);

$neto = $esNdp ? $saldo : round($saldo + $difcFull - $ppagoFull, 2);
```

En `itgecli` se siguen llenando las columnas `ppago` y `dcambio` con el valor
calculado como **referencia**. Para `ndpendi = 'S'`, esos valores **no se suman
ni se restan** al `itgecli.preabono`. El flujo interno original de Proteo
(`chabono`/`ccli`) ya aplica solo el `preabono` para `ndpendi`, por lo que no
fue necesario modificar el ERP. El campo que realmente se aplica a la factura
es `itgecli.preabono` (saldo completo o la parte que el cliente pague).

Para clientes que **no** son `ndpendi`, se mantiene el cálculo normal de
pronto pago y diferencia cambiaria.

---

## 2. Evidencia con la base de datos local (`insuaminca`)

Cliente de los 3 pagos rechazados:

```sql
SELECT cliente, nombre, tiva, ndpendi, porppago1, diasppago1
FROM scli
WHERE cliente = '05628';
```

Resultado local:

| cliente | nombre | tiva | ndpendi | porppago1 | diasppago1 |
|---|---|---|---|---|---|
| 05628 | FARMABIEN 8B (SUCURSAL LA QUINTA) C.A. | E | **S** | **2.00** | 21 |

Facturas del error (locales):

| Factura | Monto / saldo | Abonos | Pronto pago 2% | Error mostrado |
|---|---:|---:|---:|---:|
| FC-70533587 | 43.260,65 | 0,00 | 865,21 | 44.125,86 + 865,21 = **44.991,07** |
| FC-70534456 | 73.994,64 | 0,00 | 1.479,89 | 75.474,53 + 1.479,89 = **76.954,42** |
| FC-70535645 | 32.131,46 | 0,00 | 642,63 | 32.774,09 + 642,63 = **33.416,72** |

La segunda cantidad de cada línea es exactamente el **2% de pronto pago**, no la
diferencia cambiaria:

```text
43.260,65 * 2% = 865,21
73.994,64 * 2% = 1.479,89
32.131,46 * 2% = 642,63
```

Y la primera cantidad es `monto + ppago`:

```text
43.260,65 + 865,21 = 44.125,86
73.994,64 + 1.479,89 = 75.474,53
32.131,46 + 642,63 = 32.774,09
```

El backend suma `ppago` otra vez y por eso el total intentado es
`monto + 2 * ppago`.

Con el parche y la regla `ndpendi = 'S'` (sin pronto pago), para las mismas
facturas el monto aplicado es el **saldo completo**. `ppago` y `dcambio` se
guardan en `itgecli` con su valor calculado, pero **no se suman al preabono ni a
los totales**:

| Factura | `preabono` aplicado | `ppago` guardado (referencia) | `dcambio` guardado (referencia) | Validación `chabono` |
|---|---:|---:|---:|---|
| FC-70533587 | 43.260,65 | 865,21 | calculado | 43.260,65 = **saldo** ✅ |
| FC-70534456 | 73.994,64 | 1.479,89 | calculado | 73.994,64 = **saldo** ✅ |
| FC-70535645 | 32.131,46 | 642,63 | calculado | 32.131,46 = **saldo** ✅ |

El 2% que aparece en la tabla anterior era lo que el sistema intentaba aplicar
antes; con la regla confirmada, para `ndpendi = 'S'` **no se suma ni se resta**
al `preabono`. Las columnas `ppago`/`dcambio` quedan llenas como referencia,
pero el flujo interno original de Proteo (`chabono`/`ccli`) las ignora para
`ndpendi` y aplica solo `preabono`.

Consulta de verificación:

```sql
SELECT
  s.tipo_doc,
  s.numero,
  s.cod_cli,
  s.monto,
  s.abonos,
  ROUND(s.monto - s.abonos, 2) AS saldo,
  ROUND((s.monto - s.abonos) * 0.02, 2) AS ppago_2,
  g.id AS idgecli,
  g.status,
  i.preabono,
  i.ppago,
  i.dcambio
FROM smov s
LEFT JOIN itgecli i
  ON i.tipo_doc = s.tipo_doc AND i.numero = s.numero
LEFT JOIN gecli g
  ON g.id = i.idgecli
WHERE s.tipo_doc = 'FC'
  AND s.numero IN ('70533587','70534456','70535645')
  AND s.cod_cli = '05628'
ORDER BY s.numero;
```

En la base local esas facturas están limpias (`abonos = 0`, `preabono = 0`,
sin `itgecli` abierto). En la base donde ocurrió el error deben aparecer las
filas de `itgecli` con `preabono = monto + ppago` y `ppago = ppago`.

---

## 3. Caso 1: cambios de `preabono` entre las dos capturas

La gestión `idgecli = 539374` **no existe en la base local**, por eso no se pudo
comparar directamente. Las facturas del cliente `02622` sí existen, pero sin
`itgecli` abierto:

```sql
SELECT id, tipo_doc, numero, cod_cli, monto, abonos, preabono, gestion
FROM smov
WHERE tipo_doc = 'FC'
  AND numero IN ('70531083','70531026','70531061','70531060');
```

Las dos capturas probablemente son **antes y después de abrir el resumen de
cierre** de la gestión. En `geclicob.php` (`tablaresumen2`) hay un bloque que
“ajusta el último preabono” cuando la suma del detalle no cuadra con
`gecli.monto`:

```php
// geclicob.php, aproximadamente líneas 1833-1869
if ($tpreabo + $dpago > $gecli['monto']) {
    ...
    UPDATE itgecli
    SET preabono = ?, ppago = 0, dcambio = ?
    WHERE id = ?
}
```

Ese ajuste modifica `itgecli.preabono`, `ppago` y `dcambio` mientras se muestra
el resumen, y explica que los valores bajen entre una captura y otra. No es un
pago aplicado; es una mutación del detalle para cuadrar la gestión.

Para confirmarlo en la base donde sí existe `539374`:

```sql
SELECT id, cliente, monto, dpago, status, web, fecha
FROM gecli
WHERE id = 539374;

SELECT id, idgecli, tipo_doc, numero, preabono, ppago, dcambio
FROM itgecli
WHERE idgecli = 539374
ORDER BY id;

SELECT SUM(preabono) AS total_preabono
FROM itgecli
WHERE idgecli = 539374;
```

Si `SUM(preabono)` ya no coincide con `gecli.monto`, el ERP ajustó el detalle.
La regla que debe cumplirse siempre es:

```text
preabono = monto neto final a aplicar por factura
SUM(preabono) = gecli.monto
0 <= preabono <= saldo de la factura
```

Para `ndpendi = 'S'`: `ppago` y `dcambio` se guardan como referencia, pero no se aplican al `preabono`.
Para `ndpendi != 'S'`: `ppago` es el pronto pago y `dcambio` la diferencia cambiaria.

---

## 4. Parche de `api_enviapago`

> Nota: las secciones 4.1 y 4.2 muestran versiones anteriores del parche. La
> regla vigente es la de la sección 1: `ppago`/`dcambio` se calculan y guardan
> como referencia, pero para `ndpendi = 'S'` no se aplican al `preabono`.

### 4.1 Versión con la rama `ndpendi` (`practicaftp/api.php`, `proteo102/api.php`)

Reemplazar este bloque:

```php
$abono  = $this->num($factura['abono'] ?? 0);
$ppago  = $this->num($factura['ppago'] ?? 0);
$difc   = $this->num($factura['difc'] ?? 0);
$cdolar = $this->num($factura['cdolar'] ?? 0);

$itabono = $abono - $ppago;
if ($cliente['ndpendi'] == 'S') $itabono = $abono - $difc + $ppago;

$datait = array(
    'idgecli' => $maxid,
    'tipo_doc' => $factura['tipo_doc'],
    'numero' => $factura['numero'],
    'preabono' => $itabono,
    'ppago' => $ppago,
    'dolare' => $cdolar
);

if ($moneda == '$') {
    $datait['dcambio'] = 0;
} else {
    $datait['dcambio'] = $difc;
}
```

por:

```php
$abono  = $this->num($factura['abono'] ?? 0);
$ppago  = $this->num($factura['ppago'] ?? 0);
$difc   = $this->num($factura['difc'] ?? 0);
$cdolar = $this->num($factura['cdolar'] ?? 0);
$esNdp  = ($cliente['ndpendi'] == 'S');

// ndpendi='S' no aplica pronto pago ni diferencia cambiaria.
if ($esNdp) {
    $ppago = 0;
    $difc  = 0;
}

// Contrato nuevo: montoAPagar ya es el neto final.
// Contrato legado: abono (bruto) - ppago.
$preabono = (isset($factura['montoAPagar']) && $factura['montoAPagar'] !== '')
    ? $this->num($factura['montoAPagar'])
    : $this->num($abono) - $this->num($ppago);

$datait = array(
    'idgecli' => $maxid,
    'tipo_doc' => $factura['tipo_doc'],
    'numero' => $factura['numero'],
    'preabono' => $preabono,
    'ppago' => $ppago,
    'dolare' => $cdolar
);

if ($moneda == '$') {
    $datait['dcambio'] = 0;
} else {
    $datait['dcambio'] = $difc;
}
```

> `practicaftp/api.php` define `$this->num()`. Si el archivo que estás
> parcheando no la tiene (`proteo102/api.php`), reemplaza `$this->num(...)` por
> `floatval(...)`. El frontend envía los montos con punto decimal y dos
> decimales, por lo que `floatval` es suficiente.

### 4.2 Versión antigua (`proteoweb/api.php`, `proteo102/api.php`)

Si el archivo no define `num()`, usar `floatval()`:

```php
$abono  = floatval($factura['abono'] ?? 0);
$ppago  = floatval($factura['ppago'] ?? 0);
$difc   = floatval($factura['difc'] ?? 0);
$cdolar = floatval($factura['cdolar'] ?? 0);
$esNdp  = ($cliente['ndpendi'] == 'S');

// ndpendi='S' no aplica pronto pago ni diferencia cambiaria.
if ($esNdp) {
    $ppago = 0;
    $difc  = 0;
}

$preabono = (isset($factura['montoAPagar']) && $factura['montoAPagar'] !== '')
    ? floatval($factura['montoAPagar'])
    : $abono - $ppago;

$datait = array(
    'idgecli' => $maxid,
    'tipo_doc' => $factura['tipo_doc'],
    'numero' => $factura['numero'],
    'preabono' => $preabono,
    'ppago' => $ppago,
    'dolare' => $cdolar
);

$datait['dcambio'] = ($moneda == '$') ? 0 : $difc;
```

### 4.3 Parche recomendado: calcular `ppago`/`dcambio` en el backend (pago parcial)

Para que el backend sea la única fuente de verdad y soporte pago parcial, no
confíes en `ppago`/`difc` del frontend. Calcúlalos desde `smov` con los helpers
del ERP:

```php
$dbTipo = $this->db->escape($factura['tipo_doc']);
$dbNum  = $this->db->escape($factura['numero']);
$dbCli  = $this->db->escape($codCli);

$row = $this->datasis->damereg(
    "SELECT id, monto, abonos
     FROM smov
     WHERE tipo_doc=${dbTipo} AND numero=${dbNum} AND cod_cli=${dbCli}
     LIMIT 1"
);

if (empty($row)) {
    // Idealmente valida todo el detalle ANTES de insertar gecli.
    $this->sendJson([
        'status' => false,
        'mensaje' => 'Factura '.$factura['tipo_doc'].'-'.$factura['numero'].' no encontrada.'
    ]);
    return;
}

$saldo = round($row['monto'] - $row['abonos'], 2);
$esNdp = ($cliente['ndpendi'] == 'S');

// Fecha de la gestión en formato Y-m-d para calppago/caldifc.
$fbanco_db = substr($fbanco, 0, 4) . '-' . substr($fbanco, 4, 2) . '-' . substr($fbanco, 6, 2);

// ndpendi='S' no aplica pronto pago ni diferencia cambiaria.
$ppagoFull = $esNdp ? 0 : round($this->datasis->calppago($row['id'], $fbanco_db), 2);
$difcFull  = $esNdp ? 0 : round($this->datasis->caldifc($row['id'], $fbanco_db, $ppagoFull), 2);

$neto = round($saldo + $difcFull - $ppagoFull, 2);

// El frontend nuevo manda el neto; el legado manda abono bruto.
$A = (isset($factura['montoAPagar']) && $factura['montoAPagar'] !== '')
    ? round(floatval($factura['montoAPagar']), 2)
    : round(floatval($factura['abono'] ?? 0) - ($esNdp ? 0 : floatval($factura['ppago'] ?? 0)), 2);

if ($A <= 0) {
    $this->sendJson([
        'status' => false,
        'mensaje' => 'El monto a pagar de '.$factura['tipo_doc'].'-'.$factura['numero'].' debe ser mayor que cero.'
    ]);
    return;
}
if ($A > $neto + 0.01) {
    $this->sendJson([
        'status' => false,
        'mensaje' => 'El monto a pagar de '.$factura['tipo_doc'].'-'.$factura['numero'].' supera su neto ('.number_format($neto, 2, '.', '').').'
    ]);
    return;
}

$completa = ($A >= $neto - 0.01);
if ($completa) {
    $A      = $neto;
    $ppagoA = $ppagoFull;
    $difcA  = $difcFull;
} else {
    // ndpendi: se guardan los valores completos como referencia;
    // el resto: sin ppago y dcambio prorrateado.
    $ppagoA = $esNdp ? $ppagoFull : 0.00;
    $bruto  = $saldo + $difcFull;
    $difcA  = $esNdp
        ? $difcFull
        : (($difcFull > 0 && $bruto > 0)
            ? round($difcFull * $A / $bruto, 2)
            : 0.00);
}

$datait = array(
    'idgecli' => $maxid,
    'tipo_doc' => $factura['tipo_doc'],
    'numero' => $factura['numero'],
    'preabono' => $A,
    'ppago' => $ppagoA,
    'dolare' => floatval($factura['cdolar'] ?? 0)
);

$datait['dcambio'] = ($moneda == '$' && !$esNdp) ? 0 : $difcA;
```

Este bloque reemplaza todo el cálculo de `$itabono` y la rama `ndpendi`.
Ventajas:

- `ndpendi='S'`: `ppago`/`dcambio` se guardan como referencia, pero no se
  aplican al `preabono` ni generan NC/ND.
- Pago total: `preabono = saldo + difc - ppago` (o `saldo` para ndpendi).
- Pago parcial: `preabono = A`; para clientes que no son `ndpendi`, `ppago=0`
  y `dcambio` se prorratea; para `ndpendi` se conservan los valores completos
  como referencia.
- La suma del detalle sigue cuadrando con `gecli.monto`.

> Importante: el código actual inserta `gecli` antes de recorrer las facturas.
> Si vas a aplicar la validación estricta, valida todo el detalle antes de
> insertar el encabezado, o elimina el `gecli` si una factura falla, para no
> dejar gestiones incompletas.

---

## 5. Qué envía ahora el frontend

El cliente indica un **monto global** en “Monto que va a pagar”. El frontend:

- Distribuye ese monto entre las facturas seleccionadas, en el orden en que las marca.
- Capa cada factura a su neto:
  `saldo + (ndpendi = 'S' ? 0 : difc) - (ndpendi = 'S' ? 0 : ppago) - reteiva`.
- Descuenta la retención de IVA (`reteiva`) cuando el cliente es agente de
  retención. Si la retención ya está en proceso, el API ya la descontó del
  saldo y `reteiva` llega en 0, así que no se descuenta dos veces.
- Trabaja en centavos para que la suma no se desvíe por redondeo.
- Muestra el desglose por factura y la vista previa técnica.
- Si el monto supera el total seleccionado, lo ajusta al total.

`montoAPagar` por factura es el **monto distribuido**, no el saldo completo de la factura.

Y `registrarPago()` envía por factura:

| Campo | Valor | Uso |
|---|---|---|
| `monto` | monto original de la factura | referencia |
| `montoAPagar` | monto distribuido (neto o parcial) | contrato nuevo del ERP |
| `abono` | `montoAPagar + ppago` (con ppago aplicado) | compatibilidad con la API actual |
| `ppago` | pronto pago calculado | se guarda como referencia; para `ndpendi = 'S'` no se aplica |
| `difc` | diferencia cambiaria | se calcula/guarda como referencia; para `ndpendi = 'S'` no se aplica |
| `reteiva` | retención de IVA | se descuenta del monto a pagar cuando el cliente es agente de retención |
| `cdolar` | tasa de la factura | referencia |
| `preabono` | preabono original de la factura | referencia |

El total del encabezado (`monto`) es la suma de los `montoAPagar` distribuidos.

La vista **“Ver lo que se enviará al API”** dentro de la pantalla de pagos
muestra exactamente esos valores por factura.

### 5.1 Distribución en el API (compatibilidad con el frontend anterior)

Si el frontend **no** envía `montoAPagar` (Angular anterior), el API toma el
campo `monto` (el total que el cliente dice que va a pagar) y lo distribuye en
el mismo orden en que vienen las facturas:

- Cada factura recibe como máximo su neto.
- Las facturas que quedan en 0 no se insertan en `itgecli`.
- `gecli.monto` y `gecli.descrip` se actualizan para coincidir con el detalle.
- Se recalculan `ppago`/`dcambio` desde `smov`. Para `ndpendi = 'S'` se
  guardan como referencia, pero no se suman al `preabono`.

Así el flujo anterior de “monto global” sigue funcionando aunque todavía no se
suba el Angular nuevo, pero con los cálculos corregidos y sin el doble conteo
del pronto pago.

---

## 6. BBVA Provincial

El parche de BBVA (`Bbva_provincial.php`) también se ajustó: trata el
`montoAPagar` como neto final y guarda `preabono = A`. Para `ndpendi = 'S'`,
`ppago` y `dcambio` se calculan y guardan como referencia, pero **no** se
aplican al `preabono` ni a los totales. Para clientes que no son `ndpendi`,
mantiene el pronto pago y la diferencia cambiaria normales.

El archivo del servidor quedó actualizado en:

```text
system/application/controllers/finanzas/Bbva_provincial.php
```

Backup:

```text
Bbva_provincial.php.bak-20261126-124808
```

---

## 7. Orden recomendado para probar

1. Aplicar el parche de `api_enviapago` en el servidor donde está la web.
2. Confirmar con un cliente `ndpendi = 'S'` que tenga pronto pago configurado:
   - En el portal, “Total pendiente” y el monto asignado deben ser el **saldo
     completo**, sin descontar el 2%.
   - En la vista previa, `P. pago` y `D/cambio` se muestran con el badge
     **“No aplica”**.
   - `itgecli.preabono` debe ser el saldo.
   - `itgecli.ppago` y `itgecli.dcambio` se guardan con su valor calculado
     como referencia.
   - El cierre interno original de Proteo aplica solo `preabono` para
     `ndpendi`; no se modificó `smov.php`, `geclicob.php`, `gecli.php`,
     `view_ccli.php` ni `view_pccli.php`.
3. Cerrar la gestión y verificar que `smov.abonos` aumente por el saldo y que
   el sistema no muestre el error de saldo.
4. Repetir con un cliente `ndpendi != 'S'`:
   - `preabono = saldo + difc - ppago`.
   - `ppago` con el descuento normal.
   - `dcambio = difc`.
5. Probar pago parcial: `montoAPagar` menor al neto, sin doble conteo.
6. Probar el flujo BBVA con el mismo cliente `ndpendi = 'S'`; también debe
   guardar los valores calculados de `ppago`/`dcambio` como referencia, sin
   aplicarlos al `preabono`.
7. Probar el flujo BBVA con un cliente que sí tenga pronto pago/diferencia.

---

## 8. Archivos que deben subirse

Backend del portal (ERP):

```text
system/application/controllers/api.php
system/application/controllers/finanzas/Bbva_provincial.php
```

Portal Angular:

```text
dist/cv-app-insuaminca/...
```

No se modifican `smov.php`, `geclicob.php`, `gecli.php`, `view_ccli.php` ni
`view_pccli.php`. El flujo interno original de Proteo ya contempla `ndpendi`
en `chabono` y en `_pre_ccli_insert`: aplica solo `itgecli.preabono` y no
bloquea por `ppago`/`dcambio`. Las columnas `itgecli.ppago` e
`itgecli.dcambio` se guardan con su valor calculado como referencia.



