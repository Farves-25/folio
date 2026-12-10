import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';

/** Replace the splash with a readable error instead of a blank page or default state. */
function showFatal(error: unknown): void {
  console.error(error);
  const name = error instanceof Error ? error.name : '';
  const detail = error instanceof Error ? error.message : String(error);
  const hint =
    name === 'MissingAPIError' || /indexeddb/i.test(detail)
      ? 'Folio stores your library in IndexedDB, which this browser has disabled (private mode or strict privacy settings can do this).'
      : name === 'VersionError' || name === 'UpgradeError'
        ? 'Your data was saved by a newer version of Folio. Close other Folio tabs and reload.'
        : 'Your data has not been changed. Try reloading. If this keeps happening, close other Folio tabs first.';
  const root = document.querySelector('fo-root');
  if (!root) return;
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'fo-splash';
  wrap.setAttribute('role', 'alert');
  const inner = document.createElement('div');
  inner.className = 'fo-splash__inner';
  const mark = document.createElement('div');
  mark.className = 'fo-splash__mark';
  mark.textContent = 'Folio could not open';
  const msg = document.createElement('p');
  msg.className = 'fo-splash__msg';
  msg.textContent = `${hint} (${detail})`;
  const btn = document.createElement('button');
  btn.className = 'fo-splash__btn';
  btn.textContent = 'Reload';
  btn.addEventListener('click', () => location.reload());
  inner.append(mark, msg, btn);
  wrap.append(inner);
  root.append(wrap);
}

bootstrapApplication(App, appConfig).catch(showFatal);
