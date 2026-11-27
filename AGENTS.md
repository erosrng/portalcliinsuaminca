# Instrucciones del proyecto — Portal Cliente Insuaminca

## UI y diseño

- Antes de modificar interfaces, carga las skills del proyecto que apliquen:
  `design-taste-frontend`, `redesign-existing-projects`, `apple-design`,
  `emil-design-eng`.
- Para cambios de Angular o TypeScript, apóyate en `angular-architect` y
  `typescript-pro`. Para revisar o depurar, usa `code-reviewer` y
  `debugging-wizard`.
- Mantén el stack actual: Angular 19, PrimeNG, Angular Material, Bootstrap 5 y
  SCSS. No cambies de librería ni reescribas la pantalla completa sin pedirlo.
- Aplica los principios de las skills (jerarquía, espaciado, alineación,
  estados, responsive y accesibilidad), pero conserva la identidad visual de
  Insuaminca. No apliques reglas de estilo que prohíban la marca, las fuentes o
  los iconos existentes solo porque otra estética los evite.
- Revisa siempre 360 px, 768 px, 1024 px y 1280 px. Evita overflow horizontal,
  textos cortados y controles fuera de su tarjeta.
- Para montos, saldos y cantidades usa `font-variant-numeric: tabular-nums` y
  alineación decimal consistente.
- No inventes endpoints, respuestas ni datos de prueba. Usa la lógica y los
  servicios existentes.
- Verifica los estados vacío, parcial, completo, carga y error de cada flujo que
  toques, especialmente pagos y facturas.

## Calidad

- Después de cambios en Angular ejecuta `npx ng build` y corrige los errores.
- No dejes código comentado, estilos duplicados ni selectores globales nuevos
  que puedan afectar otras páginas.
- Mantén los cambios acotados al componente o flujo solicitado.

## Git / commits

- **Nunca** incluir `src/app/app.config.ts` en commits ni pushes: cada entorno
  (local, práctica, producción) tiene su propia configuración de URLs.
- No incluir `.angular/cache`, `dist`, documentación temporal ni scripts que no
  correspondan al cambio solicitado.
- Antes de commitear, revisar `git diff --cached --name-only`.

