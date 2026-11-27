# Corrección de subida de comprobantes

## Síntoma

Al registrar un pago con comprobante, el API devolvía el pago como exitoso pero
mostraba warnings de PHP:

```text
move_uploaded_file(./uploads/comprobantes/comprobante_540689.png):
Failed to open stream: Permission denied
```

El pago sí se registraba; lo que fallaba era guardar el archivo.

## Causa

La carpeta `uploads/comprobantes` no existía o no tenía permisos de escritura
para el usuario del servidor web (`wwwrun`). El código llamaba a
`move_uploaded_file()` sin comprobar el resultado, por eso salía el warning y el
API seguía respondiendo `status: true`.

## Solución aplicada

Se mantiene la ruta original:

```text
uploads/comprobantes/
```

En `system/application/controllers/api.php`:

- `ruta_comprobantes()` apunta a `FCPATH/uploads/comprobantes/`.
- Intenta crear la carpeta si no existe, pero sin emitir warnings (`@mkdir`).
- `api_enviapago()` usa `@move_uploaded_file()` y comprueba el resultado.
- El pago sigue respondiendo `status: true` aunque el comprobante no se guarde.
- La respuesta ahora incluye:
  - `comprobante_guardado: true` si el archivo se guardó.
  - `comprobante_guardado: false` + `comprobante_error` si no se pudo guardar.
- `api_guardar_comprobante()` usa la misma ruta y devuelve un error claro si la
  carpeta no tiene permisos.
- Se valida extensión (`jpg`, `jpeg`, `png`, `pdf`) y tamaño máximo de 5MB.

No se cambió la ruta ni la estructura de carpetas. La carpeta se crea/ajusta
manualmente en producción.

## Carpeta en producción

Debe existir:

```text
/srv/www/htdocs/insuaminca/uploads/comprobantes/
```

con permisos de escritura para el usuario del servidor web. Ejemplo:

```bash
mkdir -p /srv/www/htdocs/insuaminca/uploads/comprobantes
chown wwwrun:www /srv/www/htdocs/insuaminca/uploads/comprobantes
chmod 775 /srv/www/htdocs/insuaminca/uploads/comprobantes
```

Si el usuario del servidor web es otro (`www-data`, `apache`, etc.), usar el
correspondiente.

## Qué subir a producción

1. `system/application/controllers/api.php`

El visor de comprobantes (`geclicob.php`) sigue usando `uploads/comprobantes`,
así que no requiere cambios.

## Resultado esperado

- No aparecen warnings de PHP.
- Si el comprobante se guarda: `comprobante_guardado: true`.
- Si no se puede guardar: el pago queda registrado y el API devuelve
  `comprobante_guardado: false` con el motivo, sin romper la respuesta JSON.
