import { type ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { routes } from './app.routes';
import { AppStore } from './core/store/app-store';
import { ThemeService } from './core/theme/theme.service';
import { StartupService } from './core/platform/startup.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding(), withRouterConfig({ paramsInheritanceStrategy: 'always' })),
    // Hydrate every slice before the first render, so default state never flashes.
    // The static splash in index.html stays on screen until this resolves.
    provideAppInitializer(() => {
      const store = inject(AppStore);
      const theme = inject(ThemeService);
      const startup = inject(StartupService);
      return store.hydrate().then(() => {
        void theme; // constructed above: applies the hydrated theme reactively
        startup.start();
      });
    }),
  ],
};
