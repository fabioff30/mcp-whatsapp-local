import type { DatabaseSync } from 'node:sqlite';

/** Migrações em ordem; o índice + 1 é o valor de `PRAGMA user_version` depois de aplicada. */
export const MIGRACOES: string[] = [
  `
  CREATE TABLE mensagens (
    n INTEGER PRIMARY KEY,
    jid TEXT NOT NULL,
    id TEXT NOT NULL,
    de_mim INTEGER NOT NULL DEFAULT 0,
    participante TEXT,
    push_name TEXT,
    ts INTEGER NOT NULL,
    tipo TEXT NOT NULL,
    conteudo TEXT,
    jid_alt TEXT,
    UNIQUE (jid, id)
  );
  CREATE INDEX mensagens_jid_ts ON mensagens (jid, ts);
  CREATE INDEX mensagens_id ON mensagens (id);

  CREATE TABLE conversas (
    jid TEXT PRIMARY KEY,
    jid_alt TEXT,
    nome TEXT,
    nao_lidas INTEGER NOT NULL DEFAULT 0,
    ultima_ts INTEGER NOT NULL DEFAULT 0,
    grupo INTEGER NOT NULL DEFAULT 0,
    arquivada INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX conversas_jid_alt ON conversas (jid_alt);

  CREATE TABLE contatos (
    jid TEXT PRIMARY KEY,
    jid_alt TEXT,
    nome TEXT,
    push_name TEXT
  );

  CREATE TABLE estado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
  CREATE TABLE envios (ts INTEGER NOT NULL);
  CREATE INDEX envios_ts ON envios (ts);

  CREATE TABLE sessao (
    tipo TEXT NOT NULL,
    id TEXT NOT NULL,
    valor TEXT,
    PRIMARY KEY (tipo, id)
  );

  CREATE TABLE transcricoes (
    id TEXT PRIMARY KEY,
    jid TEXT,
    texto TEXT,
    modelo TEXT,
    criada_em INTEGER
  );

  -- rowid de busca = mensagens.n, para apagar e reindexar sem varrer a tabela
  CREATE VIRTUAL TABLE busca USING fts5(
    texto, jid UNINDEXED, id UNINDEXED, ts UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  `,
  // 2: marca mensagens editadas, para que um histórico antigo não desfaça a edição
  `ALTER TABLE mensagens ADD COLUMN editada INTEGER NOT NULL DEFAULT 0;`,
];

const versao = (db: DatabaseSync) =>
  Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);

/**
 * Aplica as migrações pendentes, cada uma numa transação. Dois apps podem abrir o banco novo ao
 * mesmo tempo: cada passo pega a trava de escrita (BEGIN IMMEDIATE) e só então relê a versão,
 * para não aplicar de novo uma migração que o outro acabou de fazer.
 */
export function migrar(db: DatabaseSync): void {
  if (versao(db) >= MIGRACOES.length) return;
  for (;;) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const v = versao(db);
      if (v >= MIGRACOES.length) {
        db.exec('COMMIT');
        return;
      }
      db.exec(MIGRACOES[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}
