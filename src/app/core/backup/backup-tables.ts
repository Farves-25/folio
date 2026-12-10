import type { EntityTableName } from '../db/db';
import type { Id, PersistedSliceRow, Timestamp } from '../models';

export const BACKUP_FORMAT = 'folio-backup';
export const BACKUP_VERSION = 1;

/** Every entity table, in restore order. Checked against `EntityTableName` below. */
export const BACKUP_TABLES = [
  'books',
  'collections',
  'readerStates',
  'annotations',
  'history',
  'notes',
  'drafts',
  'flashcards',
  'reviews',
  'sessions',
  'vocabulary',
] as const satisfies readonly EntityTableName[];

// Compile-time guard: adding an entity table without listing it here is an error.
type MissingTable = Exclude<EntityTableName, (typeof BACKUP_TABLES)[number]>;
const allTablesListed: [MissingTable] extends [never] ? true : MissingTable = true;
void allTablesListed;

export interface BackupManifest {
  readonly format: typeof BACKUP_FORMAT;
  readonly version: number;
  readonly createdAt: Timestamp;
  /** IndexedDB schema version of the app that wrote it. */
  readonly dbVersion: number;
  readonly counts: Readonly<Record<string, number>>;
}

export interface BackupFile {
  readonly id: string;
  readonly size: number;
  readonly addedAt: Timestamp;
  readonly bytes: Uint8Array;
}

export interface BackupCover {
  readonly bookId: Id;
  readonly mime: string;
  readonly updatedAt: Timestamp;
  readonly bytes: Uint8Array;
}

export interface BackupAsset {
  readonly id: Id;
  readonly noteId: Id;
  readonly mime: string;
  readonly createdAt: Timestamp;
  readonly bytes: Uint8Array;
}

export type BackupRow = Readonly<Record<string, unknown>> & { readonly id: Id };

export interface BackupContents {
  readonly manifest: BackupManifest;
  readonly tables: Readonly<Record<(typeof BACKUP_TABLES)[number], readonly BackupRow[]>>;
  readonly state: readonly PersistedSliceRow[];
  readonly files: readonly BackupFile[];
  readonly covers: readonly BackupCover[];
  readonly assets: readonly BackupAsset[];
}

export type BackupInput = Omit<BackupContents, 'manifest'>;
