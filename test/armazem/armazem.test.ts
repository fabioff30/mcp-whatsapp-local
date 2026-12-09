import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirBanco } from '../../src/armazem/banco.js';
import { Armazem } from '../../src/armazem/armazem.js';
import { MIGRACOES, migrar } from '../../src/armazem/esquema.js';
import { DatabaseSync } from 'node:sqlite';
import { armazemSemeado } from '../ajuda/armazem.js';
import { linha } from '../ajuda/linhas.js';

const JID = '5584900000001@s.whatsapp.net';
const dbDe = (a: Armazem) => (a as any).db;

describe('Armazém', () => {
  it('cancelarEnvio remove só o envio reservado', () => {
    const a = armazemSemeado();
    const um = a.registrarEnvio(1000);
    a.registrarEnvio(1000);
    a.cancelarEnvio(um);
    expect(a.enviosDesde(0)).toBe(1);
  });

  it('grava a mesma mensagem duas vezes e conta 1', () => {
    const a = armazemSemeado();
    a.gravarMensagens([linha()]);
    a.gravarMensagens([linha()]);
    expect(a.mensagens({ jid: JID, pagina: 1, limite: 10 }).total).toBe(1);
  });

  it('mensagens pagina do mais novo para o mais antigo', () => {
    const a = armazemSemeado({
      mensagens: [1, 2, 3, 4, 5].map((i) => linha({ id: `M${i}`, ts: 1000 + i })),
    });
    const p1 = a.mensagens({ jid: JID, pagina: 1, limite: 2 });
    expect(p1.paginas).toBe(3);
    expect(p1.total).toBe(5);
    expect(p1.registros.map((r) => r.id)).toEqual(['M5', 'M4']);
    expect(a.mensagens({ jid: JID, pagina: 3, limite: 2 }).registros.map((r) => r.id)).toEqual(['M1']);
  });

  it('filtra por gte/lte', () => {
    const a = armazemSemeado({
      mensagens: [1, 2, 3, 4, 5].map((i) => linha({ id: `M${i}`, ts: 1000 + i })),
    });
    const r = a.mensagens({ jid: JID, pagina: 1, limite: 10, gte: 1002, lte: 1004 });
    expect(r.total).toBe(3);
    expect(r.registros.map((m) => m.id)).toEqual(['M4', 'M3', 'M2']);
  });

  it('conversas traz a última mensagem e ordena por ultimaTs', () => {
    const a = armazemSemeado({
      conversas: [{ jid: JID, ultimaTs: 5 }, { jid: '5584900000002@s.whatsapp.net', ultimaTs: 9 }],
      mensagens: [linha({ id: 'A', ts: 10 }), linha({ id: 'B', ts: 30 }), linha({ id: 'C', ts: 20 })],
    });
    const cs = a.conversas();
    expect(cs.find((c) => c.jid === JID)!.ultima!.id).toBe('B');
    expect(cs.find((c) => c.jid !== JID)!.ultima).toBeNull();
    expect(cs.map((c) => c.ultimaTs).sort()).toEqual([5, 9]);
  });

  it('mapearLid preenche jidAlt e jidPorNumero acha a conversa @lid', () => {
    const pn = '5584900000001@s.whatsapp.net';
    const lid = '123456789@lid';
    const a = armazemSemeado({
      conversas: [{ jid: pn, ultimaTs: 100 }, { jid: lid, ultimaTs: 200 }],
      contatos: [{ jid: lid, nome: 'Ana' }],
    });
    a.mapearLid(lid, pn);
    expect(a.conversas().find((c) => c.jid === lid)!.jidAlt).toBe(pn);
    expect(a.contatos()[0].jidAlt).toBe(pn);
    expect(a.jidPorNumero(pn)).toBe(lid);
    expect(a.jidPorNumero('5584900000098@s.whatsapp.net')).toBeNull();
  });

  it('apagarMensagem tira da busca', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'X', conteudo: { conversation: 'orçamento fechado' } })] });
    const conta = () => Number((dbDe(a).prepare('SELECT count(*) AS c FROM busca WHERE id = ?').get('X') as any).c);
    expect(conta()).toBe(1);
    a.apagarMensagem(JID, 'X');
    expect(conta()).toBe(0);
    const m = a.mensagem('X', JID)!;
    expect(m.tipo).toBe('apagada');
    expect(m.conteudo).toBeNull();
  });

  it('editarMensagem reindexa o texto', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'X', conteudo: { conversation: 'antigo' } })] });
    a.editarMensagem(JID, 'X', { conversation: 'Novíssimo Texto' });
    const achar = (t: string) =>
      (dbDe(a).prepare('SELECT id FROM busca WHERE busca MATCH ?').all(t) as any[]).map((r) => r.id);
    expect(achar('antigo')).toEqual([]);
    expect(achar('novissimo')).toEqual(['X']);
    expect(a.mensagem('X', JID)!.conteudo).toEqual({ conversation: 'Novíssimo Texto' });
  });

  it('bytes do proto sobrevivem à ida e volta', () => {
    const chave = new Uint8Array([1, 2, 3, 250]);
    const a = armazemSemeado({
      mensagens: [linha({ id: 'F', conteudo: { imageMessage: { mediaKey: chave, caption: 'foto' } } })],
    });
    const volta = a.mensagem('F')!.conteudo!.imageMessage.mediaKey;
    expect(Array.from(volta as Uint8Array)).toEqual([1, 2, 3, 250]);
  });

  it('gravarConversas mescla campos parciais e somar/zerar não lidas', () => {
    const a = armazemSemeado({ conversas: [{ jid: JID, nome: 'Ana', naoLidas: 2 }] });
    a.gravarConversas([{ jid: JID, ultimaTs: 7 }]);
    a.somarNaoLidas(JID, 3);
    let c = a.conversas()[0];
    expect([c.nome, c.naoLidas, c.ultimaTs]).toEqual(['Ana', 5, 7]);
    a.zerarNaoLidas(JID);
    expect(a.conversas()[0].naoLidas).toBe(0);
    a.removerConversas([JID]);
    expect(a.conversas()).toEqual([]);
  });

  it('estado, maisAntigaTs e enviosDesde', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'A', ts: 50 }), linha({ id: 'B', ts: 40 })] });
    expect(a.maisAntigaTs()).toBe(40);
    expect(a.lerEstado('k')).toBeNull();
    a.gravarEstado('k', 'v');
    a.gravarEstado('k', 'w');
    expect(a.lerEstado('k')).toBe('w');
    [10, 20, 30].forEach((t) => a.registrarEnvio(t));
    expect(a.enviosDesde(20)).toBe(2);
  });

  it('abrirBanco é idempotente', () => {
    const dir = mkdtempSync(join(tmpdir(), 'armazem-'));
    try {
      const arq = join(dir, 'dados.db');
      const um = abrirBanco(arq);
      new Armazem(um).gravarMensagens([linha()]);
      um.close();
      const dois = abrirBanco(arq);
      expect(new Armazem(dois).mensagens({ jid: JID, pagina: 1, limite: 5 }).total).toBe(1);
      expect(Number((dois.prepare('PRAGMA user_version').get() as any).user_version)).toBe(MIGRACOES.length);
      if (process.platform !== 'win32') expect(statSync(arq).mode & 0o777).toBe(0o600);
      dois.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('dois processos migrando o mesmo banco novo ao mesmo tempo: o segundo não tenta criar as tabelas de novo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'armazem-'));
    const arq = join(dir, 'dados.db');
    const a = new DatabaseSync(arq);
    const b = new DatabaseSync(arq);
    try {
      a.exec('PRAGMA busy_timeout = 50');
      b.exec('PRAGMA busy_timeout = 50');
      // B lê user_version = 0 e, logo depois dessa leitura, A migra o banco inteiro.
      let primeira = true;
      const bComOutroNoMeio = {
        exec: (sql: string) => b.exec(sql),
        prepare: (sql: string) => {
          const st = b.prepare(sql);
          if (!/user_version/.test(sql) || !primeira) return st;
          return {
            get: () => {
              const r = st.get();
              primeira = false;
              try {
                migrar(a);
              } catch {
                // A esbarrou na transação de B: tentaria de novo na próxima abertura
              }
              return r;
            },
          };
        },
      } as unknown as DatabaseSync;

      expect(() => migrar(bComOutroNoMeio)).not.toThrow();
      expect(Number((b.prepare('PRAGMA user_version').get() as any).user_version)).toBe(MIGRACOES.length);
    } finally {
      a.close();
      b.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
