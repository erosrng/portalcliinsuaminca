import { inject } from '@angular/core';
import { HttpInterceptorFn, HttpRequest, HttpHandlerFn, HttpErrorResponse } from '@angular/common/http';
import { EMPTY, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = (req: HttpRequest<unknown>, next: HttpHandlerFn) => {
  const authService = inject(AuthService);

  if (req.url.includes('/login') || req.url.includes('/registrocli')) {
    return next(req);
  }

  return next(req).pipe(
    tap({
      next: (event: any) => {
        // Validamos si la respuesta del API trae el mensaje de error de token
        if (event.body && event.body.result === false && event.body.message === 'API key invalida: Token Time Expire.') {
          if (!authService.isLoggingOut()) {
            console.warn('Token expirado detectado por el API. Cerrando sesión...');
          }
          void authService.logout(true);
        }
      }
    }),
    catchError((err: HttpErrorResponse) => {
      // Si el servidor responde 401 (No autorizado), cerramos sesión una sola
      // vez y cortamos la petición para evitar errores duplicados en consola.
      if (err.status === 401) {
        if (!authService.isLoggingOut()) {
          console.warn('Sesión expirada o token inválido. Cerrando sesión...');
        }
        void authService.logout(true);
        return EMPTY;
      }
      return throwError(() => err);
    })
  );
};