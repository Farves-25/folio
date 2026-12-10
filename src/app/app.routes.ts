import { inject } from '@angular/core';
import type { Routes } from '@angular/router';
import { StartupService } from './core/platform/startup.service';
import { ShellComponent } from './layout/shell.component';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    // Reopen wherever the user was when they left (store is hydrated before routing).
    redirectTo: () => inject(StartupService).restoreUrl(),
  },
  {
    path: 'read/:bookId',
    title: 'Reading · Folio',
    loadComponent: () => import('./reader/reader.page').then((m) => m.ReaderPage),
  },
  {
    path: 'flashcards/review',
    title: 'Review · Folio',
    loadComponent: () => import('./study/review.page').then((m) => m.ReviewPage),
  },
  {
    path: '',
    component: ShellComponent,
    children: [
      {
        path: 'library',
        title: 'Library · Folio',
        loadComponent: () => import('./library/library.page').then((m) => m.LibraryPage),
      },
      {
        path: 'notes',
        title: 'Notes · Folio',
        loadComponent: () => import('./notes/notes.page').then((m) => m.NotesPage),
      },
      {
        path: 'highlights',
        title: 'Highlights · Folio',
        loadComponent: () => import('./study/highlights.page').then((m) => m.HighlightsPage),
      },
      {
        path: 'flashcards',
        title: 'Flashcards · Folio',
        loadComponent: () => import('./study/flashcards.page').then((m) => m.FlashcardsPage),
      },
      {
        path: 'vocabulary',
        title: 'Vocabulary · Folio',
        loadComponent: () => import('./study/vocabulary.page').then((m) => m.VocabularyPage),
      },
      {
        path: 'stats',
        title: 'Reading stats · Folio',
        loadComponent: () => import('./study/stats.page').then((m) => m.StatsPage),
      },
      {
        path: 'settings',
        title: 'Settings · Folio',
        loadComponent: () => import('./settings/settings.page').then((m) => m.SettingsPage),
      },
    ],
  },
  { path: '**', redirectTo: 'library' },
];
