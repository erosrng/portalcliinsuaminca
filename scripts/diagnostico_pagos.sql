-- Diagnóstico de pagos web: preabono, ppago y diferencia cambiaria
-- Base: insuaminca (ajustar el nombre si se ejecuta en otra copia)

-- 1. Cliente y configuración de pronto pago
SELECT id, cliente, nombre, tiva, ndpendi, porppago1, diasppago1, formap
FROM scli
WHERE cliente = '05628';

-- 2. Facturas del error reportado
SELECT id, tipo_doc, numero, cod_cli, monto, abonos, preabono, gestion,
       dolarcambio, fecha, vence
FROM smov
WHERE tipo_doc = 'FC'
  AND numero IN ('70533587','70534456','70535645')
  AND cod_cli = '05628'
ORDER BY numero;

-- 3. Detalle de gestión y pronto pago esperado (2%)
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
  g.monto AS gecli_monto,
  g.dpago,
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

-- 4. Caso 1: gestión 539374 (solo existe en la base donde ocurrió)
SELECT id, cliente, descrip, monto, dpago, status, web, fecha, numero
FROM gecli
WHERE id = 539374;

SELECT id, idgecli, tipo_doc, numero, preabono, ppago, dcambio, dcambiop, dolare
FROM itgecli
WHERE idgecli = 539374
ORDER BY id;

SELECT SUM(preabono) AS total_preabono,
       COUNT(*) AS facturas
FROM itgecli
WHERE idgecli = 539374;

-- 5. Invariantes que deben cumplirse en una gestión abierta
--    preabono = monto neto final por factura
--    SUM(preabono) = gecli.monto
--    ndpendi = 'S'  => ppago/dcambio quedan como referencia y no inflan preabono
SELECT
  g.id AS idgecli,
  g.cliente,
  g.monto AS gecli_monto,
  g.dpago,
  SUM(i.preabono) AS suma_preabono,
  ROUND(SUM(i.preabono) - g.monto, 2) AS diferencia,
  ROUND(SUM(CASE WHEN scli.ndpendi = 'S' THEN i.ppago   ELSE 0 END), 2) AS ppago_ref_ndpendi,
  ROUND(SUM(CASE WHEN scli.ndpendi = 'S' THEN i.dcambio ELSE 0 END), 2) AS dcambio_ref_ndpendi,
  SUM(CASE WHEN scli.ndpendi = 'S'
            AND i.preabono > (s.monto - s.abonos) + 0.01
           THEN 1 ELSE 0 END) AS filas_ndpendi_excedidas
FROM gecli g
JOIN itgecli i ON i.idgecli = g.id
JOIN scli ON scli.id = g.cliente
JOIN smov s
  ON s.tipo_doc = i.tipo_doc
 AND s.numero   = i.numero
 AND s.cod_cli  = scli.cliente
WHERE g.status IN ('A','P')
GROUP BY g.id, g.cliente, g.monto, g.dpago
HAVING ABS(SUM(i.preabono) - g.monto) > 0.01
    OR filas_ndpendi_excedidas > 0
ORDER BY g.id DESC
LIMIT 50;

-- 6. Historial de pagos web recientes del cliente
SELECT id, cliente, descrip, monto, numero, fbanco, status, web, verificado, idbpago, fecha
FROM gecli
WHERE web = 'S'
ORDER BY id DESC
LIMIT 20;
