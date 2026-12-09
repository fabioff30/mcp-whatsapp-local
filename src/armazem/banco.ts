import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { migrar } from './esquema.js';

/** Abre (ou cria) o banco, aplica as migrações e restringe o arquivo ao dono. */
export function abrirBanco(caminho: string | ':memory:'): DatabaseSync {
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  if (caminho !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrar(db);
  if (caminho !== ':memory:' && process.platform !== 'win32') {
    for (const sufixo of ['', '-wal', '-shm']) {
      try { chmodSync(caminho + sufixo, 0o600); } catch { /* o arquivo auxiliar pode não existir ainda */ }
    }
  }
  return db;
}
