// src/app/app.config.practice.ts
// Configuración de URLs para el build de práctica (reemplaza a app.config.ts
// mediante fileReplacements de la configuración "practice" en angular.json).
import { ApplicationConfig, provideZoneChangeDetection, importProvidersFrom } from '@angular/core';
import { provideRouter } from '@angular/router';
import { HttpClientModule } from '@angular/common/http';
import { routes } from './app.routes';
import { AuthService } from './auth.service';
import { NgxSpinnerModule } from 'ngx-spinner';

import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './auth.interceptor';

// *** Importación clave para las animaciones ***
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeuix/themes/aura';
// ***********************************************

export const API_URLINTER = 'https://insuaminca.ravenscorps.com/practica/api/';
export const URLSOLAINTER = 'https://insuaminca.ravenscorps.com/';
export const PROTEO_URL_ALONEINTER = 'https://insuaminca.ravenscorps.com/practica/';

export const API_URL = 'https://insuaminca.ravenscorps.com/practica/api/';
export const URLSOLA = 'https://insuaminca.ravenscorps.com/';
export const PROTEO_URL_ALONE = 'https://insuaminca.ravenscorps.com/practica/';

export const appConfig: ApplicationConfig = {
  providers: [
    provideAnimationsAsync(),
    providePrimeNG({
      theme: {
        preset: Aura,
        options: {
          darkModeSelector: false || 'none'
        }
      }
    }),
    provideHttpClient(
      withInterceptors([authInterceptor]) // Esto hará que TODAS las peticiones se vigilen
    ),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes),
    importProvidersFrom(HttpClientModule),
    importProvidersFrom(NgxSpinnerModule),
    provideAnimationsAsync()
  ]
};
