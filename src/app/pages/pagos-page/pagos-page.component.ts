
import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { MatPaginator, MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSort, Sort } from '@angular/material/sort';
import { MatCheckboxModule, MatCheckboxChange } from '@angular/material/checkbox';
import { AuthService } from './../../auth.service';
import { PortalcliLogicaService } from './../../services/portalcli-logica.service';
import { API_URL, API_URLINTER, PROTEO_URL_ALONEINTER } from './../../app.config';

import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core'; // O MatLuxonDateModule si usas Luxon

import { NavBarComponent } from "../../components/nav-bar/nav-bar.component";
import { FooterComponent } from "../../components/footer/footer.component";
import { SideBarComponent } from "../../components/side-bar/side-bar.component";
import { MatTableModule } from '@angular/material/table';
import Swal from 'sweetalert2';
import { ClicardComponent } from "../../components/clicard/clicard.component";
import { firstValueFrom, Subscription, timer } from 'rxjs';
import { FormsModule, ReactiveFormsModule, FormControl,Validators } from '@angular/forms';
import { NumeroFacturaVisualPipe, formatearNumeroFacturaVisual } from '../../pipes/numero-factura-visual.pipe';
import {
  BbvaProvincialService,
  BBVAEstado,
  BBVAFacturaPayload,
  BBVAParametrosBoton,
} from '../../services/bbva-provincial.service';

interface FacturaSeleccionada {
  selected: boolean;
  data: {
    tipo_doc: string;
    numero: string;
    sucursal: string;
    sucursal_cod: string;
    emision: string;
    entregado: string;
    vence: string;
    dias: number;
    monto: number;
    impuesto: number;
    reteiva: number;
    saldo: number;
    ppago: number;
    difc: number;
    cdolar: number;
    monto_dolar: number;
    saldo_dolar: number;
    preabono: number;
    mfactura: number;
    [key: string]: any;
  };
  montoAPagar: number;
  montoAPagarD: number;
}

/** Resumen exacto de lo que se envía al API por cada factura. */
interface PagoFacturaPreview {
  key: string;
  tipo_doc: string;
  numero: string;
  saldo: number;
  /** Pronto pago aplicado (0 si ndpendi). */
  ppago: number;
  /** Diferencia cambiaria aplicada (0 si ndpendi). */
  difc: number;
  /** Retención de IVA descontada del monto a pagar. */
  reteiva: number;
  /** Neto final de la factura (saldo + difc - ppago - reteiva). */
  neto: number;
  /** Valores originales de la factura, solo para mostrarlos en la UI. */
  ppagoVisual: number;
  difcVisual: number;
  aplicaPpago: boolean;
  aplicaDifc: boolean;
  montoAPagar: number;
  /** Monto bruto legado del contrato anterior: montoAPagar + ppago. */
  abono: number;
}

interface PagoFacturaPayload extends PagoFacturaPreview {
  monto: number;
  cdolar: number;
  preabono: number;
}

@Component({
  selector: 'app-pagos-page',
  imports: [
    NavBarComponent,
    MatCheckboxModule,
    FooterComponent,
    SideBarComponent,
    CommonModule,
    FormsModule,
    MatTableModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatPaginatorModule,
    MatInputModule,
    MatSelectModule,
    MatFormFieldModule,
    ClicardComponent,
    NumeroFacturaVisualPipe
],
  templateUrl: './pagos-page.component.html',
  styleUrl: './pagos-page.component.scss'
})

export class PagosPageComponent implements OnInit, OnDestroy {
  /** Valor histórico que viaja al backend para el flujo manual. */
  readonly tipoPagoManual = 'Pago Movil / Transferencia';
  readonly tipoPagoBBVA = 'Pago en línea BBVA Provincial';

  /** Bandera de configuración: mostrar el método BBVA en la UI. */
  bbvaHabilitado = false;
  readonly bbvaUsarMock: boolean;

  // Estado del pago en línea BBVA Provincial
  bbvaComprobante: string | null = null;
  bbvaMonto: number = 0;
  bbvaEstado: BBVAEstado | null = null;
  bbvaMensaje: string = '';
  bbvaReferencia: string = '';
  bbvaFechaPago: string = '';
  bbvaGenerando: boolean = false;
  bbvaVerificando: boolean = false;
  bbvaError: string = '';
  bbvaIntentosConsulta: number = 0;

  private bbvaPollSubscription?: Subscription;
  private bbvaConsultaId = 0;
  private bbvaGeneracionId = 0;
  private bbvaComprobanteCliente: string | null = null;
  private bbvaClienteRecuperado: string | null = null;
  private bbvaRetornoTimeout?: ReturnType<typeof setTimeout>;
  private bbvaVisibilityHandler?: () => void;
  private bbvaPageshowHandler?: () => void;
  private bbvaPopupWatcher?: ReturnType<typeof setInterval>;
  private readonly bbvaPollIntervaloMs = 5000;
  private readonly bbvaPollMaxIntentos = 120; // 120 * 5s = 10 minutos
  private readonly bbvaStorageKey = 'ultimoComprobanteBBVA';
  private readonly bbvaStorageKeyCliente = 'ultimoComprobanteBBVACli';

  pagedPagos: any[] = [];
  search: string | null = null;
  currentPage = 1;
  itemsPerPage = 10;
  totalPages = 1;
  isLoading = false;
  codCliActivo: string | null = null;
  //selectedRowsMap: { [key: string]: boolean } = {};
  selectedRowsMap: { [key: string]: FacturaSeleccionada } = {};
  selectedCount = 0;
  allPagos: any[] = [];
  showSelectedOnly = false;
  facturasACancelar: string = '';
  facturasACancelarVisual: string = '';
  montoACancelar: number = 0;
  montoACancelard: number = 0;
  /** Monto que el cliente indica que pagó/transfirió. No se llena automáticamente. */
  montoPagado: number | null = null;
  pagoPreview: PagoFacturaPreview[] = [];

  isResponsiveMode: boolean = false;

  displayedColumns: string[] = [
    'select', 'documento', 'emision', 'entregado', 'vence', 'dias',
    'monto', 'impuesto', 'reteiva', 'saldo', 'ppago', 'difc',
    'cdolar', 'monto_dolar', 'saldo_dolar', 'mfactura', 'pdf'
  ];

  @ViewChild(MatSort) sort: MatSort = new MatSort();
  private subscriptions: Subscription[] = [];
  private clienteSubscription: Subscription = new Subscription();
    public clienteData: any = {};
  clienteControl = new FormControl();
public deudaTotalAbsoluta: number = 0;

  get ndpendiActivo(): boolean {
    return this.clienteData?.ndpendi === 'S';
  }

  constructor(
    private http: HttpClient,
    public authService: AuthService,
    public portalcliLogicaService: PortalcliLogicaService,
    private bbvaProvincialService: BbvaProvincialService
  ) {
    this.bbvaHabilitado = this.bbvaProvincialService.bbvaHabilitado;
    this.bbvaUsarMock = this.bbvaProvincialService.bbvaUsarMock;
  }

  ngOnInit() {
    //this.fetchPagos();


    this.clienteSubscription = this.portalcliLogicaService.clienteData$.subscribe(
      (cliente) => {
        this.clienteData = cliente;
        this.allPagos = [];
        this.pagedPagos = [];
        this.resetearCampos();

        // Evita mostrar el comprobante de otro cliente si se cambia de farmacia.
        const codCliActual = this.authService.getCodCli();
        if (this.bbvaComprobanteCliente && codCliActual &&
            this.bbvaComprobanteCliente !== codCliActual) {
          this.resetEstadoBBVA();
          this.bbvaComprobante = null;
          this.bbvaMonto = 0;
          this.bbvaComprobanteCliente = null;
        }

        if (Object.keys(this.clienteData).length > 0 && this.fechaTransferencia) {
          this.fetchPagos();
        }

        // Si el cliente vuelve de la pasarela, el comprobante quedó guardado
        // en localStorage. Se consulta el estado cuando el cliente ya cargó.
        if (Object.keys(this.clienteData).length > 0) {
          this.recuperarPagoBBVA();
        }
      }
    );

    this.checkScreenSize();
    window.addEventListener('resize', () => this.checkScreenSize());

    // Respaldo por si la carga del cliente tarda o falla: al volver de la
    // pasarela el comprobante ya está en localStorage y se puede consultar.
    this.bbvaRetornoTimeout = setTimeout(() => {
      if (!this.bbvaClienteRecuperado) {
        this.recuperarPagoBBVA();
      }
    }, 1500);

    // Al volver del banco en la misma pestaña (o desde bfcache), consultar
    // el estado sin que el usuario tenga que pulsar "Verificar pago".
    this.bbvaVisibilityHandler = () => {
      if (document.visibilityState === 'visible' && this.bbvaComprobante) {
        this.consultarEstadoBBVA(false, false);
      }
    };
    document.addEventListener('visibilitychange', this.bbvaVisibilityHandler);

    this.bbvaPageshowHandler = () => {
      if (this.bbvaComprobante) {
        this.consultarEstadoBBVA(false, false);
      }
    };
    window.addEventListener('pageshow', this.bbvaPageshowHandler);
  }

  ngOnDestroy(): void {
    if (this.bbvaRetornoTimeout) {
      clearTimeout(this.bbvaRetornoTimeout);
    }
    if (this.bbvaVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.bbvaVisibilityHandler);
    }
    if (this.bbvaPageshowHandler) {
      window.removeEventListener('pageshow', this.bbvaPageshowHandler);
    }
    this.cancelarPollingBBVA();
    this.clearBbvaPopupWatcher();
    this.clienteSubscription.unsubscribe();
    this.subscriptions.forEach(sub => sub.unsubscribe());
  }

  onClienteSeleccionado(cliente: any) {
     // Actualiza el control del autocompletado
  }

  checkScreenSize() {
    this.isResponsiveMode = window.innerWidth <= 576;
  }

  metodoPagoSeleccionado: string = '';
  tiposPago: string[] = [];
  mostrarSelectorCuenta: boolean = false;
  cuentaSeleccionada: any = null;
  cuentas: any[] = [];
  tipoPagoSeleccionado: string = '';
  identificacion: string = '';
  fechaTransferencia: Date | string | null = null;
  fechaTransferenciaTexto: string = ''; // Fecha capturada del datepicker como YYYYMMDD (día visible)
  monto: number = 0;
  numeroReferencia: string = '';
  comprobante: any = null;
  sortColumn: string = 'numero';
  sortDirection: string = 'asc';

  /** true cuando el método elegido es el botón de pago del banco. */
  get esPagoBBVA(): boolean {
    return this.tipoPagoSeleccionado === this.tipoPagoBBVA;
  }

  showConRetencionOnly: boolean = false;

  sucursalesDisponibles: string[] = ['Maturín', 'Guarenas', 'Barquisimeto'];
  sucursalFiltro: string = '';

  getSortIcon(col: string): string {
    if (this.sortColumn !== col) return 'fas fa-sort text-muted';
    return this.sortDirection === 'asc' ? 'fas fa-sort-up' : 'fas fa-sort-down';
  }

  getBadgeClaseSucursal(sucursal: string): string {
    return ''; // deprecated, clases van por CSS vía sucursal_cod
  }

  get sucursalesUnicas(): string[] {
    return [...new Set(this.allPagos.map(r => r.sucursal).filter(Boolean))];
  }

  toggleFiltroSucursal(sucursal: string): void {
    this.sucursalFiltro = this.sucursalFiltro === sucursal ? '' : sucursal;
    this.currentPage = 1;
    this.fetchPagos();
  }

  // ============ NUEVOS MÉTODOS PARA CONTROL DE RETENCIONES ============

  // Verifica si una factura PUEDE ser seleccionada (debe tener retención cargada)
  puedeSeleccionarFactura(row: any): boolean {
    // Si el cliente es EXENTO, siempre puede seleccionar
    if (this.clienteData?.tiva!='E') {
        return true;
    }

    // Si no tiene campo estado_retencion, asumir que no tiene retención
    if (!row.estado_retencion) return false;

    const estado = row.estado_retencion.toLowerCase();

    // Solo se pueden seleccionar las que tienen retención (en proceso o aprobada)
    return estado === 'en proceso' || estado === 'aprobada' || estado === 'procesada (web)';
  }

  // Verifica si una factura NO PUEDE ser seleccionada (no tiene retención)
  noTieneRetencion(row: any): boolean {
    if (this.clienteData?.tiva!='E') {
        return false; // Nunca deshabilita si es exento
    }

    // Si no tiene campo estado_retencion, asumir que no tiene retención
    if (!row.estado_retencion) return true;
    const estado = row.estado_retencion.toLowerCase();

    // No tiene retención si está pendiente o vacío
    return estado === 'pendiente' || estado === '' || estado === null;
  }

  // Obtiene clase CSS para la fila según estado de retención
  getClaseFilaRetencion(row: any): string {
    if (this.noTieneRetencion(row)) {
      return 'fila-sin-retencion'; // Fila deshabilitada
    }
    return '';
  }

  // Obtiene icono para indicador visual
  getIconoRetencion(row: any): string {
    if (!row.estado_retencion) return 'fas fa-times-circle text-danger';

    const estado = row.estado_retencion.toLowerCase();

    switch(estado) {
      case 'en proceso':
        return 'fas fa-clock text-warning';
      case 'aprobada':
        return 'fas fa-check-circle text-success';
      case 'procesada (web)':
        return 'fas fa-hourglass-half text-info';
      case 'pendiente':
        return 'fas fa-times-circle text-danger';
      default:
        return 'fas fa-times-circle text-danger';
    }
  }

  // Obtiene tooltip informativo
  getTooltipRetencion(row: any): string {
     // Si el cliente es EXENTO
     if (this.clienteData?.tiva!='E') {
        return 'Cliente EXENTO - No requiere retención IVA\nFactura disponible para pago.';
    }

    if (!row.estado_retencion || row.estado_retencion === 'Pendiente') {
      return 'Esta factura no tiene retención cargada. No se puede seleccionar.';
    }

    let tooltip = `Estado: ${row.estado_retencion}`;

    if (row.nrocomp_aprobado) {
      tooltip += `\nComprobante aprobado: ${row.nrocomp_aprobado}`;
    } else if (row.nrocomp_proceso) {
      tooltip += `\nComprobante en proceso: ${row.nrocomp_proceso}`;
    }

    tooltip += `\nFactura disponible para pago.`;

    return tooltip;
  }

  // Obtiene badge para mostrar estado
  getBadgeRetencion(row: any): string {
    if (!row.estado_retencion) {
        return this.clienteData?.tiva!='E' ? 'Exento' : 'Sin Retención';
    }
    return row.estado_retencion;
}


  // Obtiene clase CSS para el badge
  getBadgeClaseRetencion(row: any): string {
    if (!row.estado_retencion) {
        return this.clienteData?.tiva!='E' ? 'bg-info' : 'bg-danger';
    }
    const estado = row.estado_retencion.toLowerCase();

    switch(estado) {
      case 'en proceso':
        return 'bg-warning text-dark';
      case 'aprobada':
        return 'bg-success';
      case 'procesada (web)':
        return 'bg-info text-dark';
      case 'pendiente':
        return 'bg-danger';
      default:
        return 'bg-secondary';
    }
  }

  getBadgeTitle(row: any): string {
    if (!row.estado_retencion || row.estado_retencion === 'N/A') {
        return 'Esta operación no posee o no requiere retención de IVA.';
    }

    const estado = row.estado_retencion.toLowerCase();

    switch(estado) {
        case 'en proceso':
            return 'Retención está a la espera de ser confirmada.';
        case 'aprobada':
            return 'Retención confirmada y aplicada correctamente.';
        case 'procesada (web)':
            return 'La retención fue gestionada a través del portal web.';
        case 'pendiente':
            return 'Aún no se registra el comprobante de retención.';
        default:
            return 'Estado de retención no identificado.';
    }
}

  // Muestra alerta cuando intenta seleccionar factura sin retención
  mostrarAlertaSinRetencion(row: any): void {
    if (this.clienteData?.tiva!='E') {
        return;
    }

    const numeroVisual = formatearNumeroFacturaVisual(row.numero);
    const mensaje = `La factura ${row.tipo_doc}-${numeroVisual} no tiene retención cargada.\n\nDebe cargar la retención primero en la sección correspondiente antes de poder seleccionarla para pago.`;

    row.selected = false;

    // Opcional: Si manejas un mapa de filas seleccionadas, asegúrate de borrarla de ahí también
    const rowId = this.getRowId(row);
    delete this.selectedRowsMap[rowId];

    Swal.fire({
      title: 'Retención Requerida',
      text: mensaje,
      icon: 'warning',
      confirmButtonText: 'Entendido',
      confirmButtonColor: '#1a237e',
      showCloseButton: true,
      width: 500
    });
  }

  // Verifica si hay facturas seleccionables (para deshabilitar "Seleccionar todo")
  tieneFacturasSeleccionables(): boolean {
    return this.allPagos.some(row => this.puedeSeleccionarFactura(row));
  }


  // Este método es todo lo que necesitas
  toggleMostrarConRetencion(): void {
    this.isLoading = true;

    if (this.showConRetencionOnly) {
      // Filtrar para mostrar solo las que tienen retención
      this.pagedPagos = this.allPagos
        .filter(row => !this.noTieneRetencion(row))
        .map(row => {
          const rowId = this.getRowId(row);
          return {
            ...row,
            selected: this.selectedRowsMap[rowId]?.selected || false
          };
        });
    } else {
      // Mostrar todas
      this.updatePagedPagos();
    }

    this.isLoading = false;
  }

  // ============ MÉTODOS EXISTENTES MODIFICADOS ============





  actualizarTiposPago() {
    switch (this.metodoPagoSeleccionado) {
      case 'VES':
        this.tiposPago = [this.tipoPagoManual];
        if (this.bbvaHabilitado) {
          this.tiposPago.push(this.tipoPagoBBVA);
        }
        this.mostrarSelectorCuenta = false;
        this.cuentaSeleccionada = null;
        break;
      case '$':
        this.tiposPago = ['Transferencia / Zelle'];
        this.mostrarSelectorCuenta = false;
        this.cuentaSeleccionada = null;
        break;
      case '€':
        this.tiposPago = ['Cuenta Custodia'];
        this.mostrarSelectorCuenta = false;
        this.cuentaSeleccionada = null;
        break;
      default:
        this.tiposPago = [];
        this.mostrarSelectorCuenta = false;
        this.cuentaSeleccionada = null;
    }
    this.resetEstadoBBVA();
  }


  //BUSCA CUENTAS DE BANCO
  cargarCuentas() {
    this.isLoading = true;
    const formData = new FormData();
    const token = this.authService.getToken();

    const apiUrl = `${API_URLINTER}portalcli/buscabanco`;

    const headers = new HttpHeaders({
      'X-Auth-Token': `${token}`
    });

    formData.append('fpago', this.metodoPagoSeleccionado);
    formData.append('tpago', this.tipoPagoSeleccionado);

    this.http.post(apiUrl, formData, { headers: headers }).subscribe({
      next: (response: any) => {
        if (response.status) {
          this.cuentas = (response.data || []).filter((cuenta: any) => {
            const banco = (cuenta.banco || '').toLowerCase();
            const codbanc = (cuenta.codbanc || '').toLowerCase();
            return !banco.includes('movil') && !banco.includes('móvil') &&
                   !['mp', 'md', '95'].includes(codbanc);
          });
        } else {
          console.error('Error al cargar cuentas:', response);
          this.cuentas = [];
        }
        this.isLoading = false;
      },
      error: (error) => {
        this.isLoading = false;
        console.error('Error de la API:', error);
        this.cuentas = [];
      },
    });
  }

  //METODO DE PAGO
  seleccionarMetodoPago(metodo: string) {
    this.resetearCampos();
    this.metodoPagoSeleccionado = metodo;
    this.actualizarTiposPago();
  }

  seleccionarTipoPago(tipo: string) {
    if (this.tipoPagoSeleccionado === tipo) {
      this.tipoPagoSeleccionado = '';
    } else {
      this.tipoPagoSeleccionado = tipo;
    }

    this.cancelarPollingBBVA();
    this.resetEstadoBBVA();

    if (this.tipoPagoSeleccionado === this.tipoPagoBBVA && this.metodoPagoSeleccionado === 'VES') {
      // El pago en línea no pide fecha al cliente, pero el listado de facturas
      // se calcula con la fecha del día. Se asigna internamente.
      this.limpiarSeleccionFacturas();
      this.asegurarFechaBBVA();
      this.mostrarSelectorCuenta = false;
      this.cuentaSeleccionada = null;
      this.fetchPagos();
    } else if (this.tipoPagoSeleccionado === this.tipoPagoManual && this.metodoPagoSeleccionado === 'VES') {
      this.limpiarSeleccionFacturas();
      this.mostrarSelectorCuenta = true;
      this.cargarCuentas();
    } else if (this.metodoPagoSeleccionado === '$') {
      this.mostrarSelectorCuenta = true;
      this.cargarCuentas();
    } else {
      this.mostrarSelectorCuenta = false;
      this.cuentaSeleccionada = null;
    }
  }
fechaAnterior: any = null; // Guardará la fecha antes del cambio
  seleccionarFecha(fechaSeleccionada: any) {
      if (!fechaSeleccionada) return;

      // Capturar la fecha como YYYYMMDD UNA sola vez, con el día que el usuario ve en pantalla.
      // Este string se usa en todos los envíos; no depende de la zona horaria del equipo.
      this.fechaTransferenciaTexto = this.formatearFechaSinZona(fechaSeleccionada);

      // Validar que el cliente no tenga ya un pago reportado en esa fecha
      this.validarFechaPago(fechaSeleccionada);

      // Solo reseteamos si ya había una fecha guardada y es diferente a la nueva
    if (this.fechaAnterior && this.fechaAnterior !== fechaSeleccionada) {
        this.selectedRowsMap = {};
        //this.cuentaSeleccionada = null;
        this.identificacion = '';
        this.numeroReferencia = '';
        this.comprobante = null;
        this.monto = 0;
        this.montoACancelar=0;
        this.montoPagado = null;
        this.pagoPreview = [];
    }

    // Actualizamos la fecha anterior para el próximo cambio
    this.fechaAnterior = fechaSeleccionada;

      this.fetchPagos();
  }

  // Valida que el cliente no tenga un pago ya reportado en la fecha seleccionada
  private validarFechaPago(fechaSeleccionada: any): void {
    const codCli = this.authService.getCodCli();
    if (!codCli) return;

    const fechaFormateada = this.fechaTransferenciaTexto || this.formatearFechaSinZona(fechaSeleccionada);
    if (!fechaFormateada) return;

    const formData = new FormData();
    const token = this.authService.getToken();

    formData.append('codCli', codCli);
    formData.append('fbanco', fechaFormateada);

    const headers = new HttpHeaders({
      'X-Auth-Token': `${token}`
    });

    this.http.post(`${API_URLINTER}portalcli/revisafecha`, formData, { headers }).subscribe({
      next: (response: any) => {
        if (response?.bloqueado) {
          const pago = response.pago;
          const montoStr = pago?.monto ? parseFloat(pago.monto).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00';
          const fechaPago = pago?.fbanco ? new Date(pago.fbanco).toLocaleDateString('es-VE') : '';

          Swal.fire({
            title: 'Pago ya reportado',
            html: `<div style="text-align:left;">
                    <p>Este cliente <strong>ya tiene un pago reportado en una fecha posterior</strong> a la seleccionada:</p>
                    <div class="mt-3 p-3" style="background:#f8f9fa; border-radius:8px; border:1px solid #dee2e6;">
                      <p class="mb-1"><strong>Fecha del pago:</strong> ${fechaPago}</p>
                      <p class="mb-1"><strong>Estado:</strong> ${pago?.nombre_status || pago?.status || ''}</p>
                      <p class="mb-1"><strong>Monto:</strong> Bs ${montoStr}</p>
                      <p class="mb-1"><strong>Referencia:</strong> ${pago?.numero || 'N/A'}</p>
                      <p class="mb-0"><strong>Detalle:</strong> ${pago?.descrip || 'N/A'}</p>
                    </div>
                    <p class="mt-3 text-danger"><strong>No puede reportar un pago con fecha anterior a la de un pago ya reportado.</strong></p>
                  </div>`,
            icon: 'warning',
            confirmButtonText: 'Entendido',
            confirmButtonColor: '#1a237e'
          });
          this.fechaTransferencia = '';
          this.fechaTransferenciaTexto = '';
          this.fechaAnterior = null;
          this.allPagos = [];
          this.pagedPagos = [];
        }
      },
      error: (error) => {
        console.error('Error al validar fecha:', error);
      }
    });
  }

    seleccionarCuenta(event: any) {
    if (event && event.value) {
      this.cuentaSeleccionada = this.cuentas.find(cuenta => cuenta.codbanc == event.value);
    } else {
      this.cuentaSeleccionada = null;
    }
  }


  resetearCampos() {
    this.selectedRowsMap = {};
    this.tipoPagoSeleccionado = '';
    this.cuentaSeleccionada = null;
    this.identificacion = '';
    this.fechaTransferencia = '';
    this.fechaTransferenciaTexto = '';
    this.numeroReferencia = '';
    this.comprobante = null;
    this.monto = 0;
    this.metodoPagoSeleccionado = '';

    this.montoACancelar = 0;
    this.montoPagado = null;
    this.pagoPreview = [];

    this.archivoComprobante = null;
    this.comprobanteNombre = '';
    this.facturasACancelar = '';
    this.facturasACancelarVisual = '';
  }

  /** Limpia la selección de facturas sin tocar los datos del método de pago. */
  private limpiarSeleccionFacturas(): void {
    this.selectedRowsMap = {};
    this.selectedCount = 0;
    this.montoACancelar = 0;
    this.montoACancelard = 0;
    this.montoPagado = null;
    this.pagoPreview = [];
    this.facturasACancelar = '';
    this.facturasACancelarVisual = '';
    this.updatePagedPagos();
    this.actualizarMonto();
  }

  copiarAlPortapapeles(texto: string) {
    const elementoTemporal = document.createElement('textarea');
    elementoTemporal.value = texto;
    document.body.appendChild(elementoTemporal);
    elementoTemporal.select();
    document.execCommand('copy');
    document.body.removeChild(elementoTemporal);
    Swal.fire({
      text: 'Texto copiado al portapapeles',
      icon: 'success',
      showConfirmButton: false,
      timer: 3000,
      toast: true,
      position: 'bottom-end',
    });
  }

  applyFilters(event: any) {
    this.isLoading = true;
    this.search = event.target.value;
    this.currentPage = 1;
    this.fetchPagos();
  }

  //Cambio de pagina
  pageChanged(event: PageEvent) {
    if (this.showSelectedOnly) {
      // No hacemos nada si estamos mostrando solo seleccionados
      return;
    }

    this.isLoading = true;
    this.currentPage = event.pageIndex + 1;
    this.itemsPerPage = event.pageSize;
    this.fetchPagos();
  }

  toggleSortDirection() {
    // No permitir ordenar si no se ha seleccionado método de pago y fecha
    if (!this.metodoPagoSeleccionado || !this.fechaTransferencia) {
      return;
    }
    this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    this.fetchPagos();
  }

  //Ordenamiendo de columnas
  sortData(sort: Sort) {
    // No permitir ordenar si no se ha seleccionado método de pago y fecha
    if (!this.metodoPagoSeleccionado || !this.fechaTransferencia) {
      return;
    }
    this.sortColumn = sort.active;
    this.sortDirection = sort.direction;
    if (!sort.active || sort.direction === '') {
      this.fetchPagos();
      return;
    }

    this.sortColumn = sort.active;
    this.sortDirection = sort.direction;
    this.fetchPagos();
  }


  //TRAE LAS CUENTAS POR PAGAR
  fetchPagos() {
    this.isLoading = true;
    const formData = new FormData();
    const token = this.authService.getToken();
    const codCli = this.authService.getCodCli();
    this.codCliActivo = codCli;

    const apiUrl = `${API_URLINTER}portalcli/facturaspago`;

    const headers = new HttpHeaders({
      'X-Auth-Token': `${token}`
    });

    const start = (this.currentPage - 1) * this.itemsPerPage;
    const length = this.itemsPerPage;

    formData.append('start', start.toString());
    formData.append('length', length.toString());
    formData.append('codCli', codCli ?? '');
    formData.append('search', this.search ?? '');
    formData.append('sortColumn', this.sortColumn);
    formData.append('sortDirection', this.sortDirection);
    formData.append('sucursal', this.sucursalFiltro);

    if (this.fechaTransferencia) {
      // Usar la fecha capturada del datepicker (día visible), sin reprocesar zonas horarias
      formData.append('fechapago', this.fechaTransferenciaTexto);
    }

    //formData.append('fechapago', this.fechaTransferencia);

    this.http.post(apiUrl, formData, { headers: headers }).subscribe({
      next: (response: any) => {
        this.allPagos = response.data;
        this.totalPages = Math.ceil(parseInt(response.recordsTotal) / this.itemsPerPage);
        this.deudaTotalAbsoluta = response.deudaTotalReal || 0;
        this.updatePagedPagos();
        this.isLoading = false;
      },
      error: (error) => {
        this.isLoading = false;
        console.error('Error de la API:', error);
      },
    });
  }




  //Guarda al momento de seleccionar fila
  getRowId(row: any): string {
    return `${row.tipo_doc}-${row.numero}`;
  }

  /** true si la fila tiene el id de sfac necesario para generar su factura. */
  tienePdfFactura(row: any): boolean {
    const sfacId = Number(row?.sfacid);
    return Number.isFinite(sfacId) && sfacId > 0;
  }

  /**
   * Descarga el PDF de la factura desde el generador de formatos interno,
   * igual que sfac.php: formatos/descargar/FACTURA/{id de sfac}.
   */
  descargarFacturaPDF(row: any): void {
    const sfacId = Number(row?.sfacid);
    if (!Number.isFinite(sfacId) || sfacId <= 0) {
      Swal.fire('PDF no disponible', 'Esta factura no tiene un PDF disponible para descargar.', 'info');
      return;
    }
    window.location.href = `${PROTEO_URL_ALONEINTER}formatos/descargar/FACTURA/${sfacId}`;
  }

  //CUANDO SELECCIONAMOS UNA FILA
  toggleRowSelection(row: any, checked?: boolean): void {
    // El estado nuevo viene del evento del checkbox. No se debe volver a
    // invertir aqui: con [(ngModel)] Angular ya actualizaba row.selected y el
    // toggle manual dejaba el checkbox y selectedRowsMap desincronizados,
    // sobre todo despues de buscar/filtrar la tabla.
    const nuevoEstado = (checked === undefined) ? !row.selected : checked;

    if (!this.clienteData || Object.keys(this.clienteData).length === 0) {
      row.selected = !nuevoEstado;
      Swal.fire('Atención', 'Espere a que se carguen los datos del cliente antes de seleccionar facturas.', 'info');
      return;
    }

    // El flujo BBVA asigna la fecha internamente (hoy); el flujo manual exige
    // que el cliente seleccione la fecha antes de las facturas.
    if (!this.esPagoBBVA && (!this.fechaTransferencia || !this.fechaTransferenciaTexto)) {
      row.selected = !nuevoEstado;
      Swal.fire('Atención', 'Debe seleccionar la fecha del pago antes de seleccionar facturas', 'warning');
      return;
    }

    if (this.noTieneRetencion(row)) {
      this.mostrarAlertaSinRetencion(row);
      row.selected = false;
      this.updateSelectedCount();
      this.actualizarMonto();
      this.actualizarFacturasACancelar();
      return;
    }

    const rowId = this.getRowId(row);
    const data = this.mapearFacturaData(row);
    const neto = this.calcularNetoFactura(data);

    // Una factura cuyo saldo queda en 0 por pronto pago o retención no se
    // puede incluir en una transferencia. Antes se marcaba y el resumen
    // quedaba en "1 factura / Bs 0,00", que parecía que el check no hacía nada.
    if (nuevoEstado && neto <= 0) {
      const saldo = this.redondear(Number(data.saldo) || 0);
      const ppago = this.ndpendiActivo ? 0 : this.redondear(Number(data.ppago) || 0);
      const difc = this.ndpendiActivo ? 0 : this.redondear(Number(data.difc) || 0);
      const reteiva = this.calcularReteivaFactura(data);

      delete this.selectedRowsMap[rowId];
      row.selected = false;
      this.updateSelectedCount();
      this.actualizarMonto();
      this.actualizarFacturasACancelar();

      const filas = [
        `<tr><td>Saldo</td><td style="text-align:right"><strong>Bs ${this.formatearMonto(saldo)}</strong></td></tr>`,
      ];
      if (ppago > 0) {
        filas.push(`<tr><td>Pronto pago</td><td style="text-align:right;color:#b45309"><strong>- Bs ${this.formatearMonto(ppago)}</strong></td></tr>`);
      }
      if (difc > 0) {
        filas.push(`<tr><td>Diferencia cambiaria</td><td style="text-align:right"><strong>+ Bs ${this.formatearMonto(difc)}</strong></td></tr>`);
      }
      if (reteiva > 0) {
        filas.push(`<tr><td>Retención IVA</td><td style="text-align:right;color:#b45309"><strong>- Bs ${this.formatearMonto(reteiva)}</strong></td></tr>`);
      }
      filas.push(`<tr><td><strong>Neto a transferir</strong></td><td style="text-align:right"><strong>Bs 0,00</strong></td></tr>`);

      Swal.fire({
        title: 'Factura sin monto a pagar',
        html: `<div style="text-align:left">
          <p>La factura <strong>${row.tipo_doc}-${formatearNumeroFacturaVisual(row.numero)}</strong>
          no tiene monto para transferir después de aplicar pronto pago o retención.</p>
          <table style="width:100%;border-collapse:collapse;margin:12px 0">${filas.join('')}</table>
          <p style="margin-bottom:0">No se puede incluir en este pago. Si corresponde a un pronto pago o retención,
          debe procesarse por el flujo interno, no por una transferencia.</p>
        </div>`,
        icon: 'info',
        confirmButtonText: 'Entendido',
        confirmButtonColor: '#1a237e'
      });
      return;
    }

    if (!this.selectedRowsMap[rowId]) {
      this.selectedRowsMap[rowId] = {
        selected: false,
        data: data,
        montoAPagar: 0,
        montoAPagarD: 0,
      };
    }

    const factura = this.selectedRowsMap[rowId];

    // Refrescar siempre los datos desde la fila visible. Si la factura ya
    // estaba en selectedRowsMap de una busqueda/filtro anterior, se quedaba
    // con saldo/ppago/difc viejos y el resumen podia calcular 0.
    factura.data = data;
    factura.selected = nuevoEstado;
    row.selected = nuevoEstado;

    // Al cambiar la seleccion se reinicia el reparto; el monto transferido se
    // vuelve a distribuir en distribuirMontoEntreFacturas().
    factura.montoAPagar = 0;
    factura.montoAPagarD = 0;

    // No se reconstruye la página: solo se actualiza el estado de la fila.
    // Reconstruirla con el traductor activo hacía que el navegador saltara.
    this.updateSelectedCount();
    if (this.showSelectedOnly) {
      this.filterSelectedRows();
    }
    const clavesSeleccionadas = this.getSelectedKeys();
    if (clavesSeleccionadas.length === 0) {
      // Se conserva el monto transferido aunque no queden facturas tildadas.
      this.actualizarMonto();
      this.actualizarFacturasACancelar();
      return;
    }

    // El monto transferido NO se llena automáticamente: lo escribe el cliente.
    this.distribuirMontoEntreFacturas();
  }

  /** Copia los campos de la fila que necesita el flujo de pago. */
  private mapearFacturaData(row: any): FacturaSeleccionada['data'] {
    return {
      tipo_doc: row.tipo_doc,
      numero: row.numero,
      sucursal: row.sucursal || '',
      sucursal_cod: row.sucursal_cod || '',
      codigo: row.codigo || '',
      emision: row.emision,
      entregado: row.entregado,
      vence: row.vence,
      dias: row.dias,
      monto: row.monto,
      impuesto: row.impuesto,
      reteiva: row.reteiva,
      saldo: row.saldo || 0,
      ppago: row.ppago || 0,
      difc: row.difc || 0,
      cdolar: row.cdolar,
      montod: row.montod || 0,
      saldod: row.saldod || 0,
      monto_dolar: (row.codigo === 'DFCAC' || !(row.cdolar > 0))
        ? (Number(row.montod) || 0)
        : (row.monto / row.cdolar),
      saldo_dolar: (row.codigo === 'DFCAC' || !(row.cdolar > 0))
        ? (Number(row.saldod) || 0)
        : ((row.saldo - (row.preabono || 0)) / row.cdolar),
      preabono: row.preabono || 0,
      mfactura: row.mfactura,
      estado_retencion: row.estado_retencion,
      disponible_para_retencion: row.disponible_para_retencion,
      puede_seleccionar: row.puede_seleccionar,
      nrocomp_aprobado: row.nrocomp_aprobado,
      nrocomp_proceso: row.nrocomp_proceso,
    };
  }

  // Verifica si la factura está pagada completamente
  isFacturaPagadaCompleta(key: string): boolean {
    const factura = this.selectedRowsMap[key];
    if (!factura) return false;

    const totalFactura = this.getMontoTotalFactura(key);
    const montoAPagar = Number(factura.montoAPagar) || 0;
    return montoAPagar >= totalFactura - 0.01; // Margen de 0.01 por redondeo
  }

  // Calcula el porcentaje pagado de la factura
  getPorcentajePagado(key: string): number {
    const factura = this.selectedRowsMap[key];
    if (!factura) return 0;

    const totalFactura = this.getMontoTotalFactura(key);
    const montoAPagar = Number(factura.montoAPagar) || 0;
    if (totalFactura <= 0) return 100;
    return Math.min(100, Math.round((montoAPagar / totalFactura) * 100));
  }

    getSelectedKeys(): string[] {
      return Object.keys(this.selectedRowsMap).filter(key => this.selectedRowsMap[key].selected);
    }

    /** Total pendiente de las facturas seleccionadas (sin distribuir). */
    getTotalSeleccionado(): number {
      return this.redondear(
        this.getSelectedKeys().reduce(
          (total, key) => total + this.getMontoTotalFactura(key),
          0
        )
      );
    }

    /** El cliente ya escribió un monto pagado. */
    get montoPagadoIngresado(): boolean {
      return this.montoPagado !== null && Number(this.montoPagado) > 0;
    }

    /** Monto transferido escrito por el cliente. */
    get montoTransferido(): number {
      return this.redondear(Number(this.montoPagado) || 0);
    }

    /** Total de las facturas seleccionadas, solo como referencia. */
    get montoTildado(): number {
      return this.getTotalSeleccionado();
    }

    /** Parte del monto transferido que ya se aplicó a las facturas. */
    get montoAplicado(): number {
      return this.redondear(this.montoACancelar);
    }

    /** Del monto transferido, cuánto queda pendiente por aplicar. */
    get montoPendientePorAplicar(): number {
      return this.redondear(Math.max(0, this.montoTransferido - this.montoAplicado));
    }

    /** Hay monto transferido sin aplicar a facturas. */
    get hayPendientePorAplicar(): boolean {
      return this.montoPendientePorAplicar > 0.009;
    }

    /** Porcentaje del monto transferido que ya está aplicado a facturas. */
    get porcentajeAplicadoDelTransferido(): number {
      if (this.montoTransferido <= 0) return 0;
      return Math.min(100, Math.round((this.montoAplicado / this.montoTransferido) * 100));
    }

    /** Porcentaje del monto transferido que queda pendiente por aplicar. */
    get porcentajePendienteDelTransferido(): number {
      return Math.max(0, 100 - this.porcentajeAplicadoDelTransferido);
    }

    /** Clase visual de la barra según lo aplicado del monto transferido. */
    get claseAplicacion(): string {
      if (this.montoTransferido <= 0) return 'is-none';
      if (!this.hayPendientePorAplicar) return 'is-full';
      if (this.montoAplicado <= 0) return 'is-empty';
      return 'is-partial';
    }

    trackByKey(_index: number, key: string): string {
      return key;
    }

    /** Mantiene las filas de la tabla estables al filtrar u ordenar. */
    trackByPago(_index: number, row: any): string {
      // No usar `this` aquí: Angular invoca el trackBy sin el contexto del
      // componente y lanzaba "this.getRowId is not a function".
      return `${row?.tipo_doc ?? ''}-${row?.numero ?? ''}`;
    }

    trackByPreview(_index: number, factura: PagoFacturaPreview): string {
      return factura.key;
    }

    /** Redondeo contable a 2 decimales. */
    private redondear(valor: number): number {
      return Math.round((Number(valor) || 0) * 100) / 100;
    }

    /**
     * Único cálculo del monto neto de una factura:
     * saldo + diferencia cambiaria (solo si NO es ndpendi) - pronto pago.
     *
     * Este valor es el que el cliente paga y el que se envía como montoAPagar.
     */
    private calcularNetoFactura(data: FacturaSeleccionada['data']): number {
      const saldo = Number(data.saldo) || 0;
      // ndpendi='S' no aplica pronto pago ni diferencia cambiaria.
      const ppago = this.ndpendiActivo ? 0 : (Number(data.ppago) || 0);
      const difc = this.ndpendiActivo ? 0 : (Number(data.difc) || 0);
      // El cliente agente de retención paga el saldo menos el IVA retenido.
      // Si la retención ya está en proceso, el API ya la descontó del saldo
      // y reteiva viene en 0, así que no se descuenta dos veces.
      const reteiva = this.clienteData?.tiva === 'E' ? (Number(data.reteiva) || 0) : 0;
      return this.redondear(Math.max(0, saldo + difc - ppago - reteiva));
    }

    /** Retención de IVA que se descuenta del monto a pagar. */
    private calcularReteivaFactura(data: FacturaSeleccionada['data']): number {
      return this.clienteData?.tiva === 'E' ? this.redondear(Number(data.reteiva) || 0) : 0;
    }

    /** Vista previa exacta de una factura seleccionada. */
    private crearPreviewFactura(key: string): PagoFacturaPreview {
      const item = this.selectedRowsMap[key];
      const data = item.data;
      const saldo = this.redondear(Number(data.saldo) || 0);
      const ppagoVisual = this.redondear(Number(data.ppago) || 0);
      const difcVisual = this.redondear(Number(data.difc) || 0);
      const reteiva = this.calcularReteivaFactura(data);

      const aplicaPpago = !this.ndpendiActivo;
      const aplicaDifc = !this.ndpendiActivo;
      const ppago = aplicaPpago ? ppagoVisual : 0;
      const difc = aplicaDifc ? difcVisual : 0;
      const montoAPagar = this.redondear(item.montoAPagar);

      return {
        key,
        tipo_doc: data.tipo_doc,
        numero: data.numero,
        saldo,
        ppago,
        ppagoVisual,
        aplicaPpago,
        difc,
        difcVisual,
        aplicaDifc,
        reteiva,
        neto: this.calcularNetoFactura(data),
        montoAPagar,
        // La API actual recibe 'abono' (bruto) y resta ppago. Se envía también
        // montoAPagar para que el backend nuevo use el neto directamente.
        abono: this.redondear(montoAPagar + ppago),
      };
    }

    /** Facturas con monto > 0, listas para construir el FormData del API. */
    obtenerFacturasPayload(): PagoFacturaPayload[] {
      return this.getSelectedKeys()
        .map(key => this.crearPreviewFactura(key))
        .filter(factura => factura.montoAPagar > 0)
        .map(factura => {
          const data = this.selectedRowsMap[factura.key].data;
          return {
            ...factura,
            monto: this.redondear(Number(data.monto) || 0),
            cdolar: Number(data.cdolar) || 1,
            preabono: Number(data.preabono) || 0,
          };
        });
    }

    /**
     * Detalle con el mismo contrato que pccli: se envía el abono completo de
     * cada factura seleccionada (saldo + difc - ppago - reteiva), no el monto
     * distribuido. El API replica la inserción de _pre_pccli_insert.
     */
    private agregarDetallePccli(campos: Record<string, string>, facturasFallback: PagoFacturaPayload[] = []): void {
      const claves = this.getSelectedKeys();
      const keys = claves.length > 0 ? claves : facturasFallback.map(f => f.key);

      keys.forEach((key, index) => {
        const item = this.selectedRowsMap[key];
        if (!item) return;

        const data = item.data;
        const saldo = this.redondear(Number(data.saldo) || 0);
        const monto = this.redondear(Number(data.monto) || 0);
        const ppago = this.redondear(Number(data.ppago) || 0);
        const difc = this.redondear(Number(data.difc) || 0);
        const reteiva = this.calcularReteivaFactura(data);
        const abonoPccli = this.redondear(saldo + difc - ppago - reteiva);
        const montoAPagar = this.redondear(item.montoAPagar);

        campos[`facturas[${index}][tipo_doc]`] = data.tipo_doc;
        campos[`facturas[${index}][numero]`] = data.numero;
        campos[`facturas[${index}][monto]`] = monto.toFixed(2);
        campos[`facturas[${index}][montoAPagar]`] = montoAPagar.toFixed(2);
        campos[`facturas[${index}][saldo]`] = saldo.toFixed(2);
        campos[`facturas[${index}][abono]`] = abonoPccli.toFixed(2);
        campos[`facturas[${index}][ppago]`] = ppago.toFixed(2);
        campos[`facturas[${index}][difc]`] = difc.toFixed(2);
        campos[`facturas[${index}][reteiva]`] = reteiva.toFixed(2);
        campos[`facturas[${index}][cdolar]`] = String(Number(data.cdolar) || 1);
        campos[`facturas[${index}][preabono]`] = String(Number(data.preabono) || 0);
        campos[`facturas[${index}][priori]`] = 'S';
      });
    }

    /**
     * El endpoint de pagos pierde los arreglos anidados (facturas[...]) cuando
     * el request viaja como multipart/form-data. Por eso los pagos se envían
     * URL-encoded y el comprobante se sube después con guardar_comprobante.
     */
    private serializarFormulario(campos: Record<string, string>): string {
      return Object.keys(campos)
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(campos[key] ?? '')}`)
        .join('&');
    }

    private escaparHtml(valor: string): string {
      return String(valor).replace(/[&<>"']/g, caracter => {
        switch (caracter) {
          case '&': return '&amp;';
          case '<': return '&lt;';
          case '>': return '&gt;';
          case '"': return '&quot;';
          default: return '&#39;';
        }
      });
    }

    /** El cliente escribió el monto pagado; se distribuye entre las facturas. */
    onMontoPagadoChange(): void {
      this.distribuirMontoEntreFacturas();
    }

    /**
     * Distribuye el monto global entre las facturas seleccionadas, en el orden
     * en que fueron marcadas. Cada factura recibe como máximo su neto.
     * Se trabaja en centavos para que la suma no se desvíe por redondeo.
     */
    distribuirMontoEntreFacturas(): void {
      const claves = this.getSelectedKeys();
      if (claves.length === 0) {
        this.actualizarMonto();
        this.actualizarFacturasACancelar();
        return;
      }

      const maximosCents = claves.map(key =>
        Math.round(this.getMontoTotalFactura(key) * 100)
      );
      const totalCents = maximosCents.reduce((total, valor) => total + valor, 0);

      if (totalCents <= 0) {
        claves.forEach(key => {
          this.selectedRowsMap[key].montoAPagar = 0;
          this.selectedRowsMap[key].montoAPagarD = 0;
        });
        this.actualizarMonto();
        this.actualizarFacturasACancelar();
        return;
      }

      let montoCents = Math.round(Math.max(0, Number(this.montoPagado) || 0) * 100);

      // Si el monto supera el total seleccionado, solo se distribuye hasta el
      // total. El monto escrito por el cliente se conserva para mostrar la
      // diferencia y evitar cambiarlo sin que se dé cuenta.
      if (montoCents > totalCents) {
        montoCents = totalCents;
      }

      let restanteCents = montoCents;
      claves.forEach((key, index) => {
        const asignadoCents = Math.min(maximosCents[index], restanteCents);
        const factura = this.selectedRowsMap[key];
        factura.montoAPagar = asignadoCents / 100;
        factura.montoAPagarD = 0;
        restanteCents -= asignadoCents;
      });

      // Si por redondeo sobra algún centavo, se completa desde la última factura.
      for (let i = claves.length - 1; i >= 0 && restanteCents > 0; i--) {
        const factura = this.selectedRowsMap[claves[i]];
        const actualCents = Math.round(factura.montoAPagar * 100);
        const extra = Math.min(maximosCents[i] - actualCents, restanteCents);
        if (extra > 0) {
          factura.montoAPagar = (actualCents + extra) / 100;
          restanteCents -= extra;
        }
      }

      this.actualizarMonto();
      this.actualizarFacturasACancelar();
    }

  //CAMBIA DE PAGINA
  updatePagedPagos() {
    let filtered = this.allPagos;
    if (this.sucursalFiltro) {
      filtered = filtered.filter(row => row.sucursal === this.sucursalFiltro);
    }
    this.pagedPagos = filtered.map(row => {
      const rowId = this.getRowId(row);
      const entry = this.selectedRowsMap[rowId];

      // Mantener frescos los datos de las facturas ya seleccionadas cuando
      // se busca, filtra, pagina u ordena. Sin esto el resumen podia seguir
      // usando el saldo/ppago de una carga anterior.
      if (entry) {
        entry.data = this.mapearFacturaData(row);
      }

      return {
        ...row,
        selected: entry?.selected || false
      };
    });
    this.filterSelectedRows(false);

    // Si habia un monto transferido y los datos de las facturas cambiaron,
    // volver a repartirlo para que el resumen y el servicio enviado al API
    // sigan coincidiendo con los saldos actuales.
    if (this.montoPagadoIngresado && this.getSelectedKeys().length > 0) {
      this.distribuirMontoEntreFacturas();
    }
  }

  toggleShowSelectedOnly(event: MatCheckboxChange) {
    this.isLoading = true;
    this.showSelectedOnly = event.checked;

    if (this.showSelectedOnly) {
      this.currentPage = 1;
    }

    this.updatePagedPagos();
    this.isLoading = false;
  }

  //Filtra las filas seleccionadas
  filterSelectedRows(resetPaged = true) {
    if (this.showSelectedOnly) {
      this.pagedPagos = Object.keys(this.selectedRowsMap)
        .filter(key => this.selectedRowsMap[key]?.selected)
        .map(key => {
          const factura = this.selectedRowsMap[key];
          return {
            ...factura.data,
            selected: true
          };
        });
    } else if (resetPaged) {
      this.pagedPagos = this.allPagos.map(row => {
        const rowId = this.getRowId(row);
        return {
          ...row,
          selected: this.selectedRowsMap[rowId]?.selected || false
        };
      });
    }

    this.updateSelectedCount();
    this.actualizarFacturasACancelar();
    this.actualizarMonto();
  }

  updateSelectedCount() {
    this.selectedCount = Object.keys(this.selectedRowsMap)
      .filter(key => this.selectedRowsMap[key]?.selected).length;
  }


  // Actualizar el campo de texto aquí
  actualizarFacturasACancelar() {
    const clavesSeleccionadas = Object.keys(this.selectedRowsMap)
      .filter(key => {
        const factura = this.selectedRowsMap[key];
        return factura?.selected && (Number(factura.montoAPagar) || 0) > 0;
      });

    // Valor real: se conserva con 7/9 para la gestión interna y el envío al API.
    const facturas = clavesSeleccionadas.map(key => key.replace('-', ''));
    this.facturasACancelar = 'PAGA: ' + facturas.join(', ');

    // Valor visual: solo cambia la primera cifra (7 -> B, 9 -> C) en pantalla.
    const facturasVisuales = clavesSeleccionadas.map(key => {
      const factura = this.selectedRowsMap[key];
      return `${factura.data.tipo_doc}${formatearNumeroFacturaVisual(factura.data.numero)}`;
    });
    this.facturasACancelarVisual = 'PAGA: ' + facturasVisuales.join(', ');
  }

  formatearMonto(monto: number): string {
    return monto.toLocaleString('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  //FUNCION CON RICARDO
  /* formatearFechaSinZona(fecha: any): string {
    if (!fecha) return '';

    if (fecha instanceof Date) {

      let anio  = fecha.getUTCFullYear();
      let mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
      let dia   = String(fecha.getUTCDate()).padStart(2, '0');

      //console.log(${anio}-${mes}-${dia}); // 2026-09-23
      return `${anio}${mes}${dia}`;
    }

    const str = String(fecha);

    // Si el string trae hora (ISO con T o con offset), representa un instante:
    // convertirlo a Date (UTC) y extraer el día con getters LOCALES,
    // así en zonas positivas (Europa) no se recorta el día UTC anterior.
    if (/T|Z|\+|-/.test(str) && /\d/.test(str)) {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        const anio = d.getFullYear();
        const mes = ('0' + (d.getMonth() + 1)).slice(-2);
        const dia = ('0' + d.getDate()).slice(-2);
        return `${anio}${mes}${dia}`;
      }
    }

    // Si es string de fecha pura tipo "2026-03-17", tomar solo la parte de fecha
    const match = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (match) {
      const anio = match[1];
      const mes = ('0' + match[2]).slice(-2);
      const dia = ('0' + match[3]).slice(-2);
      return `${anio}${mes}${dia}`;
    }

    return '';
  } */

  // Convierte la fecha del datepicker a YYYYMMDD sin depender de la zona horaria del navegador
  formatearFechaSinZona(fecha: any): string {
    if (!fecha) return '';

    // Caso 1: Date del datepicker de Material -> medianoche LOCAL del navegador.
    // Se usan getters locales para devolver el mismo día que el usuario vio en pantalla.
    // (getUTCDate() daría el día anterior en zonas con offset positivo, ej. Europa)
    if (fecha instanceof Date) {
      const anio = fecha.getFullYear();
      const mes = ('0' + (fecha.getMonth() + 1)).slice(-2);
      const dia = ('0' + fecha.getDate()).slice(-2);
      return `${anio}${mes}${dia}`;
    }

    const str = String(fecha).trim();

    // Caso 2: string de fecha pura "2026-10-05" o "2026/10/05" -> se toma la fecha literal.
    // (No debe pasar por new Date() porque JS lo interpreta como UTC medianoche,
    // y en zonas negativas como Venezuela devolvería el día anterior)
    const matchPuro = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (matchPuro) {
      return `${matchPuro[1]}${('0' + matchPuro[2]).slice(-2)}${('0' + matchPuro[3]).slice(-2)}`;
    }

    // Caso 3: string ISO de MEDIANOCHE UTC EXACTA (ej. "2026-10-05T00:00:00.000Z").
    // Es una fecha calendario serializada, NO un instante: se toma el día literal
    // para que "05" no se convierta en "04" al pasarlo a zona Venezuela (UTC-4).
    const matchUTC = str.match(/^(\d{4})-(\d{2})-(\d{2})T00:00:00(\.\d+)?Z$/);
    if (matchUTC) {
      return `${matchUTC[1]}${matchUTC[2]}${matchUTC[3]}`;
    }

    // Caso 4: string ISO con hora u offset (instante real, ej. "2026-09-21T22:00:00.000Z").
    // Se convierte a Date y se extrae el día con getters LOCALES del navegador
    // (así en zonas positivas como Europa no se recorta el día).
    if (/T\d|\dZ|[+-]\d{2}:?\d{2}$/.test(str)) {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        const anio = d.getFullYear();
        const mes = ('0' + (d.getMonth() + 1)).slice(-2);
        const dia = ('0' + d.getDate()).slice(-2);
        return `${anio}${mes}${dia}`;
      }
    }

    // Caso 5: fallback, extraer primera fecha encontrada en el texto
    const match = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (match) {
      const anio = match[1];
      const mes = ('0' + match[2]).slice(-2);
      const dia = ('0' + match[3]).slice(-2);
      return `${anio}${mes}${dia}`;
    }

    return '';
  }

  soloNumeros(event: KeyboardEvent): void {
    const charCode = event.which ? event.which : event.keyCode;
    const key = event.key;
    if (
      (charCode < 48 || charCode > 57) &&
      key !== '.' &&
      key !== 'Backspace' &&
      key !== 'Tab' &&
      key !== 'Delete' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowRight' &&
      key !== 'Home' &&
      key !== 'End'
    ) {
      event.preventDefault();
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
  }

  soloNumerosMonto(event: KeyboardEvent): void {
    const charCode = event.which ? event.which : event.keyCode;
    const key = event.key;
    if (
      (charCode < 48 || charCode > 57) &&
      key !== '.' &&
      key !== 'Backspace' &&
      key !== 'Tab' &&
      key !== 'Delete' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowRight' &&
      key !== 'Home' &&
      key !== 'End'
    ) {
      event.preventDefault();
    }
  }

comprobanteFile: File | null = null;
comprobanteNombre: string = '';
comprobanteError: string = '';
maxFileSize = 5 * 1024 * 1024;
allowedTypes = ['image/jpeg', 'image/png', 'application/pdf'];

//importa el comprobante del pago
onFileSelected(event: Event): void {
  const input = event.target as HTMLInputElement;

  if (input.files && input.files.length > 0) {
    const file = input.files[0];

    // Validar tipo de archivo
    if (!this.allowedTypes.includes(file.type)) {
      this.comprobanteError = 'Formato de archivo no permitido';
      this.comprobanteFile = null;
      this.comprobanteNombre = '';
      return;
    }

    // Validar tamaño
    if (file.size > this.maxFileSize) {
      this.comprobanteError = 'El archivo excede el tamaño máximo de 5MB';
      this.comprobanteFile = null;
      this.comprobanteNombre = '';
      return;
    }

    // Si pasa las validaciones
    this.comprobanteError = '';
    this.comprobanteFile = file;
    this.comprobanteNombre = file.name;
  }
}

  //ENVIA PAGO
  async enviapago() {
    if (this.esPagoBBVA) {
      // El pago en línea se procesa con el botón del banco, no con este flujo.
      await this.generarBotonBBVA();
      return;
    }

    this.isLoading = true;
    const codCli = this.codCliActivo || this.authService.getCodCli();

    // El monto pagado es obligatorio y lo escribe el cliente.
    const montoPagado = Number(this.montoPagado);
    if (!this.montoPagado || Number.isNaN(montoPagado) || montoPagado <= 0) {
      Swal.fire('Error', 'Debe ingresar el monto que pagó o transfirió.', 'error');
      this.isLoading = false;
      return;
    }

    if (this.hayPendientePorAplicar) {
      Swal.fire(
        'Falta aplicar el monto',
        `Tienes ${this.metodoPagoSeleccionado === 'VES' ? 'Bs' : '$'} ${this.formatearMonto(this.montoPendientePorAplicar)} pendientes por aplicar. Selecciona más facturas o ajusta el monto transferido.`,
        'warning'
      );
      this.isLoading = false;
      return;
    }

    // Validar datos obligatorios
    if (!this.numeroReferencia || !this.montoACancelar || !this.cuentaSeleccionada || !this.fechaTransferencia || !this.metodoPagoSeleccionado) {
      Swal.fire('Error', 'Por favor complete todos los campos obligatorios', 'error');
      this.isLoading = false;
      return;
    }

    // Validar archivo (obligatorio, la API también lo exige)
    if (!this.archivoComprobante) {
      Swal.fire('Error', 'Debe adjuntar el comprobante de pago', 'error');
      this.isLoading = false;
      return;
    }

    // Facturas con monto > 0. El cálculo ya viene centralizado.
    const facturasSeleccionadas = this.obtenerFacturasPayload();

    if (facturasSeleccionadas.length === 0) {
      Swal.fire('Error', 'Debe seleccionar al menos una factura con monto a pagar', 'error');
      this.isLoading = false;
      return;
    }

    // Mostrar confirmación
    const confirmResult = await this.mostrarConfirmacionPago(facturasSeleccionadas);
    if (!confirmResult.isConfirmed) {
      this.isLoading = false;
      return;
    }

    // Registrar el pago (el comprobante viaja en la misma petición)
    const resultadoPago = await this.registrarPago(facturasSeleccionadas, codCli);

    if (resultadoPago?.success) {
      // El comprobante ya se envió junto con el pago
      this.resetearCampos();
    }

    this.isLoading = false;
  }

  // Función para mostrar la confirmación del pago
  private async mostrarConfirmacionPago(facturasSeleccionadas: PagoFacturaPayload[]): Promise<any> {
    const simboloMoneda = this.metodoPagoSeleccionado === 'VES' ? 'Bs ' : '$ ';
    const montoPagado = this.redondear(Number(this.montoPagado) || 0);
    const totalSeleccionado = this.redondear(this.getTotalSeleccionado());

    const formatear = (valor: number): string =>
      simboloMoneda + valor.toLocaleString('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });

    const montoFormateado = formatear(montoPagado);
    const totalSeleccionadoFormateado = formatear(totalSeleccionado);

    const detallesFacturas = facturasSeleccionadas.map(f => {
      const montoIndividual = f.montoAPagar || 0;
      return `
        <div class="d-flex justify-content-between border-bottom pb-1 mb-1">
          <span>${f.tipo_doc}-${formatearNumeroFacturaVisual(f.numero)}</span>
          <span>${formatear(montoIndividual)}</span>
        </div>
      `;
    }).join('');

    return await Swal.fire({
      title: '¿Este es el monto que transferiste?',
      width: 'min(680px, 92vw)',
      html: `
        <div style="text-align:left;font-size:1.15rem;">
          <div style="text-align:center;margin-bottom:1rem;">
            <div style="font-size:1rem;text-transform:uppercase;letter-spacing:.08em;color:#6c757d;">Monto transferido</div>
            <div style="font-size:2.6rem;font-weight:800;color:#1a237e;line-height:1.1;">${montoFormateado}</div>
          </div>

          <div style="display:flex;justify-content:space-between;gap:1rem;padding:.75rem 1rem;background:#f8f9fa;border-radius:10px;margin-bottom:1rem;font-size:1.15rem;">
            <span>Total tildado</span>
            <strong>${totalSeleccionadoFormateado}</strong>
          </div>

          <p style="font-weight:700;margin-bottom:.5rem;font-size:1.15rem;">Se abonará en estas facturas:</p>
          <div style="max-height:220px;overflow-y:auto;background:#f8f9fa;padding:12px;border-radius:10px;font-size:1.15rem;">
            ${detallesFacturas}
          </div>

          ${this.montoPendientePorAplicar > 0
            ? `<div style="margin-top:1rem;padding:.8rem 1rem;background:#fffdf3;border-left:5px solid #ffc107;border-radius:10px;font-size:1.15rem;">
                 <strong>Pendiente por aplicar:</strong> ${formatear(this.montoPendientePorAplicar)}
               </div>`
            : `<div style="margin-top:1rem;padding:.8rem 1rem;background:#f2fbf5;border-left:5px solid #198754;border-radius:10px;font-size:1.15rem;">
                 <strong>Monto transferido aplicado en su totalidad.</strong>
               </div>`}

          <p style="margin-top:1rem;margin-bottom:0;font-weight:700;font-size:1.2rem;">
            ¿Confirmas que este es el monto que transferiste?
          </p>
        </div>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, es correcto',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#1a237e',
      cancelButtonColor: '#d33'
    });
  }

  // Función para registrar el pago (sin el archivo)
    private async registrarPago(facturasSeleccionadas: PagoFacturaPayload[], codCli: string | null): Promise<any> {
  const campos: Record<string, string> = {};
  const token = this.authService.getToken();

  // Datos generales del pago
  campos['codCli'] = codCli ?? '';
  campos['descripcion'] = this.facturasACancelar;
  campos['referencia'] = this.numeroReferencia;
  campos['monto'] = this.montoACancelar.toFixed(2);
  campos['montod'] = this.montoACancelard.toFixed(2);

  // Contrato compatible con pccli: monto recibido + abono completo por factura.
  campos['modo_pccli'] = 'S';
  campos['servicio'] = this.montoACancelar.toFixed(2);
  campos['cambiod'] = this.metodoPagoSeleccionado === 'USD' ? this.montoTransferido.toFixed(2) : '0.00';
  campos['percepcion'] = '0';
  campos['multip'] = 'N';
  campos['descua'] = '0.00';
  campos['tipo_doc'] = 'AB';
  campos['fpago'] = 'NC';
  campos['pedido'] = '';

  // Datos del banco si existe cuenta seleccionada
  if (this.cuentaSeleccionada) {
    campos['codigo_banco'] = this.cuentaSeleccionada.codbanc;
    campos['banco'] = this.cuentaSeleccionada.banco;
    campos['bancocli'] = this.cuentaSeleccionada.banco;
    campos['cuenta'] = this.cuentaSeleccionada.numcuent;
  }

  // Tipo de pago y moneda
  if (this.fechaTransferencia) {
    campos['fbanco'] = this.fechaTransferenciaTexto;
  }

  campos['tipo_pago'] = this.tipoPagoSeleccionado;
  campos['moneda'] = this.metodoPagoSeleccionado;

  // Detalle con el mismo contrato que pccli: abono completo por factura.
  // El API recalcula ppago/difc/reteiva desde smov y actualiza smov/itgecli.
  this.agregarDetallePccli(campos, facturasSeleccionadas);

  const body = this.serializarFormulario(campos);
  const headers = new HttpHeaders({
    'X-Auth-Token': `${token}`,
    'Content-Type': 'application/x-www-form-urlencoded'
  });

  try {
    // ==========================================
    // NUEVA VALIDACIÓN: Revisar gestión interna
    // ==========================================
    // Mostrar loader mientras se procesa el pago
    Swal.fire({
      title: 'Procesando pago...',
      text: 'Por favor espere',
      allowOutsideClick: false,
      allowEscapeKey: false,
      showConfirmButton: false,
      didOpen: () => Swal.showLoading()
    });

    const checkGestion: any = await this.http.post(`${API_URLINTER}portalcli/revisagestion`, body, { headers }).toPromise();

    if (!checkGestion || checkGestion.status === false) {
      let detalleFacturas = '';
      // Validamos con .data que es donde viaja la lista de facturas retenidas
      if (checkGestion.data && checkGestion.data.length > 0) {
        detalleFacturas = '<br><small class="text-danger">Facturas afectadas: ' +
          checkGestion.data.map((f: any) => `${f.tipo_doc}-${formatearNumeroFacturaVisual(f.numero)}`).join(', ') +
          '</small>';
      }

      Swal.close();
      Swal.fire({
        title: 'Acción Bloqueada',
        html: `Una o más de las facturas seleccionadas presentan una <strong>gestión interna en la droguería</strong> y no pueden ser pagadas en este momento. ${detalleFacturas}`,
        icon: 'warning'
      });
      return { success: false };
    }
    // ==========================================

    // Si pasa la validación, procedemos a registrar el pago normalmente.
    // El comprobante se sube después, con guardar_comprobante, porque en
    // multipart/form-data el API no recibe el arreglo facturas[...].
    const response: any = await this.http.post(`${API_URLINTER}portalcli/enviapago`, body, { headers }).toPromise();

    if (response?.status) {
      const comprobante = this.archivoComprobante
        ? await this.enviarComprobante(response.idPago)
        : { ok: true };
      Swal.close();
      const resumenPago = `
        <p>${response.mensaje}</p>
        <div class="mt-3 text-left">
          <p><strong>Referencia:</strong> ${this.numeroReferencia}</p>
          <p><strong>Total pagado:</strong> ${this.metodoPagoSeleccionado === 'VES' ? 'Bs ' : '$ '}${this.montoACancelar.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}</p>
        </div>
        ${comprobante.ok ? '' : `<p class="text-danger mt-2">El pago quedó registrado, pero no se pudo guardar el comprobante: ${this.escaparHtml(comprobante.error || 'error desconocido')}</p>`}
      `;

      Swal.fire({
        title: 'Pago registrado',
        html: resumenPago,
        icon: comprobante.ok ? 'success' : 'warning'
      });
      this.pagedPagos = [];

      return { success: true, idPago: response.idPago };
    } else {
      Swal.close();
      Swal.fire('Error', response?.mensaje || 'Ocurrió un error al procesar el pago', 'error');
      return { success: false };
    }
  } catch (error) {
    Swal.close();
    console.error('Error de la API:', error);
    Swal.fire('Error', 'Ocurrió un error al procesar la solicitud', 'error');
    return { success: false };
  }
}

// ==================== PAGO EN LÍNEA BBVA PROVINCIAL ====================

/**
 * El pago en línea no muestra fecha al cliente, pero el listado de facturas
 * y el cálculo de días/diferencia cambiaria usan la fecha del día.
 */
private asegurarFechaBBVA(): void {
  const hoy = new Date();
  this.fechaTransferencia = hoy;
  this.fechaTransferenciaTexto = this.formatearFechaSinZona(hoy);
  this.fechaAnterior = hoy;
}

/** Facturas seleccionadas con monto a pagar mayor a cero. */
private obtenerFacturasBBVA(): BBVAFacturaPayload[] {
  return this.obtenerFacturasPayload().map(factura => ({
    tipo_doc: factura.tipo_doc,
    numero: factura.numero,
    montoAPagar: factura.montoAPagar,
    neto: factura.neto,
  }));
}

/** Genera la orden en el ERP y dibuja el botón del banco. */
async generarBotonBBVA(): Promise<void> {
  if (!this.bbvaHabilitado || !this.esPagoBBVA) {
    return;
  }

  const facturas = this.obtenerFacturasBBVA();
  if (facturas.length === 0) {
    Swal.fire(
      'Atención',
      'Seleccione al menos una factura e indique un monto a pagar mayor a cero.',
      'warning'
    );
    return;
  }

  const total = parseFloat(
    facturas.reduce((suma, factura) => suma + factura.montoAPagar, 0).toFixed(2)
  );
  if (total <= 0) {
    Swal.fire('Atención', 'El monto total a pagar debe ser mayor a cero.', 'warning');
    return;
  }

  const codCli = this.codCliActivo || this.authService.getCodCli();
  if (!codCli) {
    Swal.fire('Error', 'No se pudo identificar el cliente. Inicie sesión nuevamente.', 'error');
    return;
  }

  this.cancelarPollingBBVA();
  this.resetEstadoBBVA();
  const generacionId = this.bbvaGeneracionId;
  this.bbvaGenerando = true;
  this.bbvaComprobante = null;
  this.bbvaMonto = 0;

  let popup: Window | null = null;
  if (!this.bbvaProvincialService.bbvaUsarMock) {
    popup = this.abrirPopupBBVA();
    if (!popup) {
      this.bbvaGenerando = false;
      return;
    }
    this.escribirCargandoPopup(popup);
  }

  try {
    const response = await firstValueFrom(
      this.bbvaProvincialService.crearBoton(codCli, facturas)
    );

    if (!response?.status || !response.params || !response.comprobante) {
      throw new Error(
        response?.mensaje || 'El ERP no devolvió los datos para generar el botón de pago.'
      );
    }

    if (generacionId !== this.bbvaGeneracionId) {
      // El usuario cambió de método mientras se creaba la orden.
      this.guardarComprobanteBBVA(response.comprobante, codCli);
      if (popup && !popup.closed) popup.close();
      return;
    }

    this.bbvaComprobante = response.comprobante;
    this.bbvaComprobanteCliente = codCli;
    this.bbvaMonto = Number(response.monto ?? total);
    this.guardarComprobanteBBVA(response.comprobante, codCli);

    if (this.bbvaProvincialService.bbvaUsarMock) {
      this.bbvaEstado = 'GE';
      this.bbvaMensaje =
        'Modo simulación activo: no se llama a la pasarela del banco. ' +
        'Use el botón de prueba para consultar el estado.';
      this.iniciarPollingBBVA();
      return;
    }

    if (!popup || popup.closed) {
      throw new Error(
        'La ventana de BBVA se cerró antes de completar la orden. ' +
        'La orden quedó generada; puede verificarla con "Verificar pago".'
      );
    }

    this.dibujarBotonBBVA(response.params);
    const form = document.getElementById('bbvaPayForm') as HTMLFormElement | null;
    if (!form) {
      throw new Error('No se pudo preparar el formulario de pago de BBVA.');
    }

    form.target = 'bbvaPayPopup';
    form.submit();
    popup.focus();
    this.vigilarPopupBBVA(popup);

    this.bbvaEstado = 'GE';
    this.bbvaMensaje = 'Orden generada. Complete el pago en la ventana de BBVA.';
    this.iniciarPollingBBVA();
  } catch (error) {
    if (popup && !popup.closed) popup.close();
    if (generacionId !== this.bbvaGeneracionId) {
      return;
    }
    this.bbvaError = this.mensajeErrorBBVA(
      error,
      'No se pudo generar el botón de pago de BBVA Provincial.'
    );
    Swal.fire({
      title: 'Pago en línea BBVA',
      text: this.bbvaError,
      icon: 'error',
      confirmButtonText: 'Entendido',
    });
  } finally {
    if (generacionId === this.bbvaGeneracionId) {
      this.bbvaGenerando = false;
    }
  }
}

/** Abre el popup vacío con el mensaje de carga. */
private abrirPopupBBVA(): Window | null {
  const ancho = 620;
  const alto = 820;
  const left = Math.max(0, Math.round((window.screen.width - ancho) / 2));
  const top = Math.max(0, Math.round((window.screen.height - alto) / 2));

  const popup = window.open(
    '',
    'bbvaPayPopup',
    `popup=yes,width=${ancho},height=${alto},left=${left},top=${top},resizable=yes,scrollbars=yes`
  );

  if (!popup) {
    Swal.fire({
      title: 'Ventana bloqueada',
      text: 'El navegador bloqueó la ventana de BBVA. Permita las ventanas emergentes para este sitio e intente de nuevo.',
      icon: 'warning',
      confirmButtonText: 'Entendido'
    });
    return null;
  }

  return popup;
}

private escribirCargandoPopup(popup: Window): void {
  try {
    popup.document.open();
    popup.document.write(`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>BBVA Provincial</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#072146}
  .box{text-align:center}
  .spinner{width:42px;height:42px;border:4px solid #dbe4ee;border-top-color:#004481;border-radius:50%;animation:g 1s linear infinite;margin:0 auto 18px}
  h1{font-size:20px;margin:0 0 6px}
  p{font-size:13px;color:#64748b;margin:0}
  @keyframes g{to{transform:rotate(360deg)}}
</style>
</head>
<body><div class="box"><div class="spinner"></div><h1>BBVA Provincial</h1><p>Generando la orden de pago...</p></div></body>
</html>`);
    popup.document.close();
  } catch (_) {
    // Si el navegador no permite escribir en about:blank, el formulario
    // igualmente reemplazará el contenido al enviarse.
  }
}

/** Consulta manual del estado (botón “Verificar pago”). */
verificarPagoBBVA(): void {
  this.consultarEstadoBBVA(true, false);
}

/**
 * Al volver de la pasarela se recupera el comprobante guardado en
 * localStorage y se consulta el estado automáticamente.
 */
private recuperarPagoBBVA(): void {
  // El pago en línea BBVA está oculto temporalmente.
  if (!this.bbvaHabilitado) {
    return;
  }

  const comprobante = localStorage.getItem(this.bbvaStorageKey);
  if (!comprobante) {
    return;
  }

  const codCli = this.authService.getCodCli();
  if (codCli && this.bbvaClienteRecuperado === codCli) {
    return;
  }
  this.bbvaClienteRecuperado = codCli ?? '';

  const comprobanteCliente = localStorage.getItem(this.bbvaStorageKeyCliente);
  if (comprobanteCliente && codCli && comprobanteCliente !== codCli) {
    // El comprobante pertenece a otro cliente: no se consulta ni se muestra.
    this.resetEstadoBBVA();
    this.bbvaComprobante = null;
    this.bbvaMonto = 0;
    this.bbvaComprobanteCliente = null;
    return;
  }

  this.bbvaComprobante = comprobante;
  this.bbvaComprobanteCliente = comprobanteCliente || codCli;
  this.consultarEstadoBBVA(true, false);
}

private async consultarEstadoBBVA(
  mostrarAlerta: boolean,
  desdePolling: boolean
): Promise<void> {
  // El pago en línea BBVA está oculto temporalmente.
  if (!this.bbvaHabilitado) {
    return;
  }

  const comprobante =
    this.bbvaComprobante || localStorage.getItem(this.bbvaStorageKey);

  if (!comprobante) {
    if (mostrarAlerta) {
      Swal.fire('Atención', 'No hay un comprobante de pago BBVA para consultar.', 'warning');
    }
    return;
  }

  if (this.bbvaVerificando) {
    return;
  }

  this.bbvaVerificando = true;
  const consultaId = ++this.bbvaConsultaId;

  try {
    const response = await firstValueFrom(
      this.bbvaProvincialService.consultarEstado(
        comprobante,
        this.bbvaComprobanteCliente || this.codCliActivo || this.authService.getCodCli() || undefined
      )
    );

    // Si el usuario cambió de método o generó otra orden, se descarta la
    // respuesta anterior.
    if (consultaId !== this.bbvaConsultaId) {
      return;
    }

    if (!response?.status) {
      this.bbvaError =
        response?.mensaje || 'No se pudo consultar el estado del pago en el banco.';
      if (mostrarAlerta) {
        Swal.fire('Pago en línea BBVA', this.bbvaError, 'error');
      }
      return;
    }

    this.bbvaComprobante = comprobante;
    const estado = response.estado
      ? (String(response.estado).toUpperCase() as BBVAEstado)
      : null;
    this.bbvaEstado = estado;
    this.bbvaMensaje = response.mensaje || response.error || this.mensajeEstadoBBVA(estado ?? undefined);
    this.bbvaReferencia = response.referencia || '';
    this.bbvaFechaPago = response.fecha_pago || '';
    this.bbvaError = '';

    if (response.monto !== undefined && response.monto !== null && Number(response.monto) > 0) {
      this.bbvaMonto = Number(response.monto);
    }

    switch (estado) {
      case 'PA': {
        this.cancelarPollingBBVA();
        this.bbvaIntentosConsulta = 0;
        localStorage.removeItem(this.bbvaStorageKey);
        localStorage.removeItem(this.bbvaStorageKeyCliente);

        const montoConfirmado = this.bbvaMonto > 0
          ? this.formatearMonto(this.bbvaMonto)
          : this.formatearMonto(this.montoACancelar);
        if (mostrarAlerta) {
          Swal.fire({
            title: 'Pago confirmado por el banco',
            html: `
              <p>${this.bbvaMensaje}</p>
              <div style="text-align:left; margin-top:12px;">
                <p class="mb-1"><strong>Comprobante:</strong> ${this.bbvaComprobante}</p>
                ${this.bbvaReferencia ? `<p class="mb-1"><strong>Referencia:</strong> ${this.bbvaReferencia}</p>` : ''}
                ${this.bbvaFechaPago ? `<p class="mb-1"><strong>Fecha:</strong> ${this.bbvaFechaPago}</p>` : ''}
                <p class="mb-0"><strong>Monto:</strong> Bs ${montoConfirmado}</p>
              </div>
            `,
            icon: 'success',
            confirmButtonText: 'Entendido',
          });
        }

        this.limpiarSeleccionFacturas();
        this.bbvaEstado = 'PA';
        if (!this.esPagoBBVA) {
          this.bbvaComprobante = null;
          this.bbvaMonto = 0;
          this.bbvaComprobanteCliente = null;
        }
        if (!this.fechaTransferencia || !this.fechaTransferenciaTexto) {
          this.asegurarFechaBBVA();
        }
        this.fetchPagos();
        break;
      }

      case 'EP': {
        this.bbvaMensaje = response.mensaje || 'Pago en proceso. Consultando al banco...';
        if (mostrarAlerta && !desdePolling) {
          Swal.fire({
            title: 'Pago en proceso',
            text: 'El banco todavía no confirma el pago. Se consultará automáticamente cada 5 segundos durante 2 minutos.',
            icon: 'info',
            confirmButtonText: 'Entendido',
          });
        }
        if (!desdePolling) {
          this.iniciarPollingBBVA();
        }
        break;
      }

      case 'RE':
      case 'CA':
      case 'ER':
      case 'AN': {
        this.cancelarPollingBBVA();
        localStorage.removeItem(this.bbvaStorageKey);
        localStorage.removeItem(this.bbvaStorageKeyCliente);
        if (mostrarAlerta || desdePolling) {
          Swal.fire({
            title: 'Pago no completado',
            html: `
              <p>${this.bbvaMensaje}</p>
              ${this.bbvaReferencia ? `<p class="mb-0"><strong>Referencia:</strong> ${this.bbvaReferencia}</p>` : ''}
              <p class="mt-2 mb-0">Puede intentar generar un nuevo botón de pago.</p>
            `,
            icon: 'error',
            confirmButtonText: 'Entendido',
          });
        }
        if (!this.esPagoBBVA) {
          this.bbvaComprobante = null;
          this.bbvaMonto = 0;
          this.bbvaComprobanteCliente = null;
        }
        break;
      }

      case 'GE':
      default:
        // La orden existe pero aún no se pagó: solo se muestra el estado.
        break;
    }
  } catch (error) {
    if (consultaId !== this.bbvaConsultaId) {
      return;
    }
    this.bbvaError = this.mensajeErrorBBVA(
      error,
      'No se pudo consultar el estado del pago en el banco.'
    );
    if (mostrarAlerta) {
      Swal.fire('Pago en línea BBVA', this.bbvaError, 'error');
    }
  } finally {
    if (consultaId === this.bbvaConsultaId) {
      this.bbvaVerificando = false;
    }
  }
}

/**
 * Reintenta la consulta cada 5 segundos. Se detiene al confirmar/rechazar o
 * después de 2 minutos (24 intentos).
 */
private iniciarPollingBBVA(): void {
  this.cancelarPollingBBVA();
  this.bbvaIntentosConsulta = 0;

  this.bbvaPollSubscription = timer(
    this.bbvaPollIntervaloMs,
    this.bbvaPollIntervaloMs
  ).subscribe(() => {
    if (this.bbvaEstado !== 'EP' && this.bbvaEstado !== 'GE') {
      this.cancelarPollingBBVA();
      return;
    }

    this.bbvaIntentosConsulta++;
    if (this.bbvaIntentosConsulta > this.bbvaPollMaxIntentos) {
      this.cancelarPollingBBVA();
      this.bbvaMensaje =
        'El pago sigue en proceso. Puede verificar nuevamente en unos minutos.';
      return;
    }

    this.consultarEstadoBBVA(false, true);
  });
}

private cancelarPollingBBVA(): void {
  this.bbvaPollSubscription?.unsubscribe();
  this.bbvaPollSubscription = undefined;
}

/** Limpia el estado visual del pago BBVA (no borra el comprobante guardado). */
private resetEstadoBBVA(): void {
  this.bbvaConsultaId++;
  this.bbvaGeneracionId++;
  this.cancelarPollingBBVA();
  this.clearBbvaPopupWatcher();
  this.bbvaEstado = null;
  this.bbvaMensaje = '';
  this.bbvaReferencia = '';
  this.bbvaFechaPago = '';
  this.bbvaError = '';
  this.bbvaGenerando = false;
  this.bbvaVerificando = false;
  this.bbvaIntentosConsulta = 0;

  document.getElementById('bbvaPayForm')?.remove();
}

/** Guarda el comprobante para recuperarlo al volver de la pasarela. */
private guardarComprobanteBBVA(comprobante: string, codCli: string): void {
  localStorage.setItem(this.bbvaStorageKey, comprobante);
  localStorage.setItem(this.bbvaStorageKeyCliente, codCli);
}

/**
 * Dibuja el botón de pago sin depender de los JS del banco.
 *
 * El instructivo de BBVA indica que el botón recibe los parámetros
 * parametro1..parametro5, apikey y firma. La firma HMAC se calcula en
 * el ERP; acá solo se construye el formulario que abre la pasarela.
 */
private dibujarBotonBBVA(params: BBVAParametrosBoton): void {
  // El formulario se agrega fuera del <form> principal para evitar formularios
  // anidados (HTML no los permite). El botón del template lo dispara.
  document.getElementById('bbvaPayForm')?.remove();

  const form = document.createElement('form');
  form.id = 'bbvaPayForm';
  form.method = 'post';
  form.action = params.url;
  form.target = 'bbvaPayPopup';
  form.rel = 'noopener noreferrer';
  form.acceptCharset = 'UTF-8';
  form.style.display = 'none';

  const campos: Record<string, string> = {
    // Contrato explícito del botón: cédula, comprobante corto y monto.
    cedula: params.cedula,
    comprobante: params.comprobante ?? params.factura,
    monto: params.monto,
    // Parámetros históricos del botón Provincial.
    parametro1: params.cedula,
    parametro2: params.monto,
    parametro3: params.campo,
    parametro4: params.factura,
    parametro5: params.descripcion,
    apikey: params.apikey,
    firma: params.firma,
    // El "1" es el argumento de la función oficial del botón, no un campo
    // del formulario POST. No se envía como `opcion`.
  };

  // Algunas versiones de la pasarela usan apiKey/API_KEY en lugar de apikey.
  campos['apiKey'] = params.apikey;
  campos['API_KEY'] = params.apikey;

  Object.entries(campos).forEach(([nombre, valor]) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = nombre;
    input.value = valor ?? '';
    form.appendChild(input);
  });

  document.body.appendChild(form);
}

private vigilarPopupBBVA(popup: Window): void {
  this.clearBbvaPopupWatcher();
  this.bbvaPopupWatcher = setInterval(() => {
    if (popup.closed) {
      this.clearBbvaPopupWatcher();
      if (this.bbvaComprobante) {
        this.consultarEstadoBBVA(false, false);
      }
    }
  }, 1000);
}

private clearBbvaPopupWatcher(): void {
  if (this.bbvaPopupWatcher) {
    clearInterval(this.bbvaPopupWatcher);
    this.bbvaPopupWatcher = undefined;
  }
}

private mensajeEstadoBBVA(estado?: BBVAEstado): string {
  switch (estado) {
    case 'GE':
      return 'Botón de pago generado. Aún no se ha completado el pago.';
    case 'EP':
      return 'Pago en proceso. Consultando al banco...';
    case 'PA':
      return 'Pago confirmado por el banco.';
    case 'RE':
      return 'Pago rechazado por el banco.';
    case 'CA':
      return 'Pago cancelado.';
    case 'ER':
      return 'Ocurrió un error al procesar el pago.';
    case 'AN':
      return 'La orden de pago fue anulada.';
    default:
      return 'Estado del pago no disponible.';
  }
}

private mensajeErrorBBVA(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const apiMessage = error.error?.mensaje || error.error?.message;
    if (apiMessage) {
      return apiMessage;
    }
    if (error.status === 0) {
      return 'No se pudo conectar con el servidor. Verifique su conexión e intente nuevamente.';
    }
    if (error.status === 401 || error.status === 403) {
      return 'La sesión no es válida o expiró. Inicie sesión nuevamente.';
    }
    return `${fallback} (HTTP ${error.status}).`;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}


archivoComprobante: File | null = null;

handleFileUpload(event: any) {
  const file = event.target.files[0];

  // Validaciones
  if (!file) {
    this.archivoComprobante = null;
    return;
  }

  // Validar tamaño (5MB)
  if (file.size > 5 * 1024 * 1024) {
    Swal.fire('Error', 'El archivo no debe exceder los 5MB', 'error');
    event.target.value = ''; // Limpiar input
    this.archivoComprobante = null;
    return;
  }

  // Validar tipo de archivo
  const validExtensions = ['image/jpeg', 'image/png', 'application/pdf'];
  if (!validExtensions.includes(file.type)) {
    Swal.fire('Error', 'Formato de archivo no válido. Use JPG, PNG o PDF', 'error');
    event.target.value = ''; // Limpiar input
    this.archivoComprobante = null;
    return;
  }

  // Si pasa las validaciones, almacenar el archivo
  this.archivoComprobante = file;
  Swal.fire('Éxito', 'Archivo cargado correctamente', 'success');
}

private async enviarComprobante(idPago: string): Promise<{ ok: boolean; error?: string }> {
  if (!this.archivoComprobante) return { ok: true };
  if (!idPago) return { ok: false, error: 'El API no devolvió el ID del pago.' };

  const formData = new FormData();
  const token = this.authService.getToken();

  formData.append('comprobante', this.archivoComprobante);
  formData.append('idPago', String(idPago));

  const headers = new HttpHeaders({
    'X-Auth-Token': `${token}`
  });

  try {
    const response: any = await this.http.post(`${API_URLINTER}portalcli/guardar_comprobante`, formData, { headers }).toPromise();
    if (response?.success === true) {
      return { ok: true };
    }
    const error = response?.message || response?.mensaje || 'No se pudo guardar el comprobante.';
    console.error('Error al guardar comprobante:', response);
    return { ok: false, error };
  } catch (error) {
    console.error('Error al subir comprobante:', error);
    return { ok: false, error: 'No se pudo conectar con el servidor para guardar el comprobante.' };
  }
}

// ==================== CÁLCULO DEL PAGO ====================

/**
 * Monto neto de la factura: saldo + diferencia cambiaria (si aplica) - ppago.
 * Es la misma fórmula que usa el backend para calcular el preabono.
 */
getMontoTotalFactura(key: string): number {
  const factura = this.selectedRowsMap[key];
  return factura ? this.calcularNetoFactura(factura.data) : 0;
}

/** Recalcula el total a pagar sumando únicamente los montos de las facturas. */
actualizarMonto(): void {
  this.pagoPreview = this.obtenerFacturasPayload();

  this.montoACancelar = this.redondear(
    this.pagoPreview.reduce((total, factura) => total + factura.montoAPagar, 0)
  );
  this.montoACancelard = this.redondear(
    this.getSelectedKeys().reduce((total, key) => {
      return total + (Number(this.selectedRowsMap[key].montoAPagarD) || 0);
    }, 0)
  );
}

}
