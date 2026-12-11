import { DOCUMENT, Injectable, inject } from '@angular/core';
import { CommandService } from './command.service';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SEQUENCE_TIMEOUT_MS = 1200;

/** "mod+shift+k" from a keyboard event; printable symbols ignore shift ("?" not "shift+?"). */
export function comboFromEvent(e: KeyboardEvent): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  const parts: string[] = [];
  if (IS_MAC ? e.metaKey : e.ctrlKey) parts.push('mod');
  if (IS_MAC && e.ctrlKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  const printableSymbol = e.key.length === 1 && !/[a-z0-9]/i.test(e.key);
  if (e.shiftKey && !printableSymbol) parts.push('shift');
  parts.push(key === ' ' ? 'space' : key);
  return parts.join('+');
}

/** Human-readable label for a binding, platform aware. */
export function formatKeys(binding: string): string[] {
  return binding.split(' ').map((chord) =>
    chord
      .split('+')
      .map((k) => {
        switch (k) {
          case 'mod':
            return IS_MAC ? '⌘' : 'Ctrl';
          case 'shift':
            return IS_MAC ? '⇧' : 'Shift';
          case 'alt':
            return IS_MAC ? '⌥' : 'Alt';
          case 'arrowleft':
            return '←';
          case 'arrowright':
            return '→';
          case 'arrowup':
            return '↑';
          case 'arrowdown':
            return '↓';
          case 'escape':
            return 'Esc';
          case 'space':
            return 'Space';
          default:
            return k.length === 1 ? k.toUpperCase() : k[0]?.toUpperCase() + k.slice(1);
        }
      })
      .join(IS_MAC ? '' : '+'),
  );
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(target.type);
  }
  return false;
}

/** Global keyboard dispatcher for commands, including two-key sequences ("g l"). */
@Injectable({ providedIn: 'root' })
export class ShortcutService {
  private readonly commands = inject(CommandService);
  private pending: { chord: string; at: number } | null = null;

  constructor() {
    inject(DOCUMENT).addEventListener('keydown', (e) => this.onKeydown(e));
  }

  private onKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    // A modal dialog owns the keyboard.
    if (document.querySelector('dialog[open]')) return;

    const chord = comboFromEvent(e);
    const editable = isEditable(e.target);
    const now = Date.now();
    const pending = this.pending && now - this.pending.at < SEQUENCE_TIMEOUT_MS ? this.pending.chord : null;
    this.pending = null;

    // Later registrations win: a page's own commands (e.g. the reader's Shift+N, Ctrl+B, /)
    // override app-wide ones bound to the same keys.
    const candidates = [...this.commands.available()].reverse();
    let startsSequence = false;
    for (const cmd of candidates) {
      if (editable && !cmd.allowInInputs) continue;
      for (const binding of cmd.keys ?? []) {
        const chords = binding.split(' ');
        const match =
          chords.length === 1 ? chords[0] === chord && !pending : pending !== null && chords[0] === pending && chords[1] === chord;
        if (match) {
          e.preventDefault();
          this.commands.run(cmd.id);
          return;
        }
        if (chords.length === 2 && chords[0] === chord) startsSequence = true;
      }
    }
    if (startsSequence && !editable) this.pending = { chord, at: now };
  }
}
