import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { catchError, delay } from 'rxjs/operators';
import { API_URLINTER } from '../app.config';
import { environment } from '../../environments/environment';
import { AuthService } from '../auth.service';

/** Estados que devuelve el ERP para una orden del botón BBVA Provincial. */
export type BBVAEstado = 'GE' | 'EP' | 'PA' | 'RE' | 'CA' | 'ER' | 'AN';

/** Datos que el backend entrega para dibujar el botón del banco. */
export interface BBVAParametrosBoton {
  url: string;
  cedula: string;
  monto: string;
  campo: string;
  factura: string;
  /** Comprobante corto (máx. 11) que se envía al botón. */
  comprobante?: string;
  descripcion: string;
  apikey: string;
  firma: string;
}

export interface BBVACrearBotonResponse {
  status: boolean;
  comprobante?: string;
  /** Comprobante corto usado por el botón; el interno de 16 queda en `comprobante`. */
  comprobante_btn?: string;
  monto?: string;
  mensaje?: string;
  params?: BBVAParametrosBoton;
}

export interface BBVAEstadoResponse {
  status: boolean;
  estado?: BBVAEstado;
  referencia?: string;
  fecha_pago?: string;
  monto?: number | string;
  verificado?: string;
  mensaje?: string;
  error?: string;
}

/** Factura que se envía al endpoint crear_boton_bbva. */
export interface BBVAFacturaPayload {
  tipo_doc: string;
  numero: string;
  montoAPagar: number;
  /** Neto final de la factura (incluye retención si aplica). */
  neto?: number;
}

/**
 * Configuración del pago en línea BBVA Provincial.
 *
 * - bbvaHabilitado: muestra u oculta el método de pago en la UI.
 * - bbvaUsarMock: true usa respuestas simuladas locales (útil mientras el ERP
 *   todavía no tiene los endpoints). Al pasar el backend a producción, dejar
 *   en false y ajustar las rutas si fuesen distintas.
 *
 * IMPORTANTE: la firma HMAC y el secreto del banco viven SOLO en el backend.
 * El frontend únicamente reenvía los parámetros que recibe del ERP.
 */
export const BBVA_CONFIG = {
  // El build de producción usa environment.ts (false). El build de práctica
  // usa environment.practice.ts (true) mediante fileReplacements.
  bbvaHabilitado: environment.bbvaHabilitado,
  bbvaUsarMock: false,
  rutaCrearBoton: 'portalcli/crear_boton_bbva',
  rutaEstadoBoton: 'portalcli/estado_boton_bbva',
};

@Injectable({
  providedIn: 'root',
})
export class BbvaProvincialService {
  readonly bbvaHabilitado: boolean = BBVA_CONFIG.bbvaHabilitado;
  readonly bbvaUsarMock: boolean = BBVA_CONFIG.bbvaUsarMock;

  constructor(
    private http: HttpClient,
    private authService: AuthService
  ) {}

  /**
   * Crea la orden en el ERP y devuelve los parámetros para dibujar el botón
   * del banco. El backend calcula la firma y valida las facturas.
   */
  crearBoton(
    codCli: string,
    facturas: BBVAFacturaPayload[],
    telefono?: string
  ): Observable<BBVACrearBotonResponse> {
    if (this.bbvaUsarMock) {
      return this.crearBotonMock(codCli, facturas);
    }

    // El API pierde los arreglos anidados (facturas[...]) en multipart/form-data;
    // por eso el payload se envía como application/x-www-form-urlencoded.
    const campos: Record<string, string> = { codCli };

    facturas.forEach((factura, index) => {
      campos[`facturas[${index}][tipo_doc]`] = factura.tipo_doc;
      campos[`facturas[${index}][numero]`] = factura.numero;
      campos[`facturas[${index}][montoAPagar]`] = Number(factura.montoAPagar).toFixed(2);
      if (factura.neto !== undefined) {
        campos[`facturas[${index}][neto]`] = Number(factura.neto).toFixed(2);
      }
    });

    if (telefono) {
      campos['telefono'] = telefono;
    }

    return this.http.post<BBVACrearBotonResponse>(
      `${API_URLINTER}${BBVA_CONFIG.rutaCrearBoton}`,
      this.serializarFormulario(campos),
      { headers: this.headers() }
    ).pipe(
      catchError(error => this.normalizarErrorBBVA(error))
    );
  }

  /** Consulta el estado de la orden creada (GE, EP, PA, RE, CA, ER, AN). */
  consultarEstado(comprobante: string, codCli?: string): Observable<BBVAEstadoResponse> {
    if (this.bbvaUsarMock) {
      return this.consultarEstadoMock(comprobante);
    }

    const campos: Record<string, string> = { comprobante };
    if (codCli) {
      campos['codCli'] = codCli;
    }

    return this.http.post<BBVAEstadoResponse>(
      `${API_URLINTER}${BBVA_CONFIG.rutaEstadoBoton}`,
      this.serializarFormulario(campos),
      { headers: this.headers() }
    ).pipe(
      catchError(error => this.normalizarErrorBBVA(error))
    );
  }

  /**
   * Convierte errores crudos del ERP/banco en mensajes que el cliente pueda
   * entender. Un status 200 con HTML suele significar un fatal de PHP (por
   * ejemplo, falta la librería Bbva_provincial.php en el servidor).
   */
  private normalizarErrorBBVA(error: unknown): Observable<never> {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 200) {
        console.error('BBVA: el ERP devolvió una respuesta que no es JSON.', error.error);
        return throwError(() => new Error(
          'El ERP devolvió una respuesta no válida al generar el botón. ' +
          'Verifique que la librería BBVA Provincial esté instalada y configurada en el servidor.'
        ));
      }

      if (error.status === 404) {
        return throwError(() => new Error(
          'No se encontró el endpoint de BBVA Provincial en el ERP. ' +
          'Verifique la ruta portalcli/crear_boton_bbva.'
        ));
      }

      const mensaje = error.error?.mensaje || error.error?.message;
      if (mensaje) {
        return throwError(() => new Error(mensaje));
      }
    }

    return throwError(() => error);
  }

  private serializarFormulario(campos: Record<string, string>): string {
    return Object.keys(campos)
      .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(campos[key] ?? '')}`)
      .join('&');
  }

  private headers(): HttpHeaders {
    const token = this.authService.getToken();
    return new HttpHeaders({
      'X-Auth-Token': `${token ?? ''}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
  }

  // ======================= MOCK LOCAL =======================
  // Simula la respuesta del ERP mientras los endpoints no existen.
  // Primera consulta de estado: EP. Segunda consulta: PA.

  private crearBotonMock(
    _codCli: string,
    facturas: BBVAFacturaPayload[]
  ): Observable<BBVACrearBotonResponse> {
    const monto = facturas
      .reduce((total, factura) => total + (Number(factura.montoAPagar) || 0), 0)
      .toFixed(2);
    const comprobante = `001${Date.now()}`.slice(0, 16);

    const response: BBVACrearBotonResponse = {
      status: true,
      comprobante,
      monto,
      params: {
        url: 'https://qaboton.provincial.com/VEBPPP/',
        cedula: 'V00000000',
        monto,
        campo: 'BTN|02411|04141234567',
        factura: comprobante,
        descripcion: 'PAGO FACTURAS INSUAMINCA',
        apikey: 'MOCK_APIKEY',
        firma: 'MOCK_FIRMA',
      },
    };

    // Se guardan datos del mock para que las respuestas sean coherentes.
    sessionStorage.setItem(`bbvaMockMonto_${comprobante}`, monto);

    return of(response).pipe(delay(600));
  }

  private consultarEstadoMock(
    comprobante: string
  ): Observable<BBVAEstadoResponse> {
    const storageKey = `bbvaMockEstado_${comprobante}`;
    const intentos = Number(sessionStorage.getItem(storageKey) ?? '0') + 1;
    sessionStorage.setItem(storageKey, intentos.toString());

    const monto = Number(sessionStorage.getItem(`bbvaMockMonto_${comprobante}`)) || 0;
    const pagado = intentos >= 2;
    const response: BBVAEstadoResponse = pagado
      ? {
          status: true,
          estado: 'PA',
          referencia: `1169${Date.now().toString().slice(-7)}`,
          fecha_pago: new Date().toISOString().slice(0, 19).replace('T', ' '),
          monto,
          verificado: 'S',
          mensaje: 'Pago confirmado por el banco',
        }
      : {
          status: true,
          estado: 'EP',
          monto,
          verificado: 'N',
          mensaje: 'Pago en proceso',
        };

    return of(response).pipe(delay(400));
  }
}
