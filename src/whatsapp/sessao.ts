import type { DatabaseSync } from 'node:sqlite';
import { BufferJSON, initAuthCreds, proto } from 'baileys';
import type { AuthenticationCreds, AuthenticationState, SignalDataTypeMap } from 'baileys';

/**
 * Sessão do Baileys na tabela `sessao(tipo, id, valor)`.
 *
 * - Credenciais: linha (tipo='creds', id='creds'). Nenhum tipo de chave do Baileys se chama
 *   'creds', então não há colisão com as chaves do Signal.
 * - Chaves: (tipo = nome do tipo no Baileys, id = id da chave), genérico por tipo; por isso
 *   `lid-mapping`, `device-list`, `tctoken`, `message-secret` etc. funcionam sem código extra.
 * - Valores em JSON via `BufferJSON`, que preserva Buffer/Uint8Array.
 */
const TIPO_CREDS = 'creds';
const ID_CREDS = 'creds';

export type SessaoSqlite = {
  state: AuthenticationState;
  salvarCreds(): void;
  apagar(): void;
  /**
   * Lê de novo as credenciais do banco. Outro processo (outro cliente MCP) pode ter pareado ou
   * atualizado a sessão. Só chame sem socket aberto: o socket guarda o objeto antigo.
   */
  recarregar(): void;
  /** Pareamento concluído: `account` só é gravado no pair-success (`me` aparece antes, no pedido de código). */
  pareado(): boolean;
};

export function usarSessaoSqlite(db: DatabaseSync): SessaoSqlite {
  const ler = db.prepare('SELECT valor FROM sessao WHERE tipo = ? AND id = ?');
  const gravar = db.prepare(
    'INSERT INTO sessao (tipo, id, valor) VALUES (?, ?, ?) ON CONFLICT (tipo, id) DO UPDATE SET valor = excluded.valor',
  );
  const remover = db.prepare('DELETE FROM sessao WHERE tipo = ? AND id = ?');
  const listarLinhas = db.prepare('SELECT id, valor FROM sessao WHERE tipo = ? ORDER BY id');
  const listarIds = db.prepare('SELECT id FROM sessao WHERE tipo = ? ORDER BY id');

  // Outros processos usam o mesmo arquivo; BEGIN IMMEDIATE evita ficar com a escrita travada no meio.
  const transacao = (fn: () => void) => {
    db.exec('BEGIN IMMEDIATE');
    try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const codificar = (v: unknown) => JSON.stringify(v, BufferJSON.replacer);
  const decodificar = (tipo: string, texto: string): any => {
    const v = JSON.parse(texto, BufferJSON.reviver);
    return tipo === 'app-state-sync-key' && v ? proto.Message.AppStateSyncKeyData.fromObject(v) : v;
  };

  const lerCreds = (): AuthenticationCreds | null => {
    const salvos = ler.get(TIPO_CREDS, ID_CREDS) as { valor: string } | undefined;
    return salvos ? JSON.parse(salvos.valor, BufferJSON.reviver) : null;
  };
  let creds: AuthenticationCreds = lerCreds() ?? initAuthCreds();

  const state: AuthenticationState = {
    // getter: depois de apagar(), quem lê state.creds enxerga as credenciais novas
    get creds() { return creds; },
    keys: {
      get: (tipo, ids) => {
        const saida: Record<string, any> = {};
        for (const id of ids) {
          const linha = ler.get(tipo, id) as { valor: string } | undefined;
          if (linha?.valor != null) saida[id] = decodificar(tipo, linha.valor);
        }
        return saida as any;
      },
      set: (dados) => {
        transacao(() => {
          for (const tipo of Object.keys(dados)) {
            const porId = (dados as Record<string, Record<string, unknown>>)[tipo];
            for (const id of Object.keys(porId)) {
              const valor = porId[id];
              if (valor === null || valor === undefined) remover.run(tipo, id);
              else gravar.run(tipo, id, codificar(valor));
            }
          }
        });
      },
      // Apaga as chaves e mantém as credenciais, como o `clear` do Baileys.
      clear: () => { db.prepare('DELETE FROM sessao WHERE tipo <> ?').run(TIPO_CREDS); },
      list: async function* <T extends keyof SignalDataTypeMap>(tipo: T) {
        for (const l of listarLinhas.all(tipo) as { id: string; valor: string }[]) {
          if (l.valor != null) yield [l.id, decodificar(tipo, l.valor)] as const;
        }
      },
      listIds: async function* (tipo) {
        for (const l of listarIds.all(tipo) as { id: string }[]) yield l.id;
      },
    },
  };

  return {
    state,
    salvarCreds() { gravar.run(TIPO_CREDS, ID_CREDS, codificar(creds)); },
    apagar() {
      transacao(() => { db.exec('DELETE FROM sessao'); });
      creds = initAuthCreds();
    },
    recarregar() {
      const salvos = lerCreds();
      if (salvos) creds = salvos;
      // Sem linha no banco: só troca se a cópia em memória era de uma sessão pareada (apagada por
      // outro processo). Credenciais novas e não pareadas não precisam ser geradas de novo.
      else if (creds.account) creds = initAuthCreds();
    },
    pareado() { return !!creds.account; },
  };
}
