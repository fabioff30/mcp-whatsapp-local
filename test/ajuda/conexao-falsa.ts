import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Armazem } from '../../src/armazem/armazem.js';
import type { Deps } from '../../src/ferramentas/base.js';
import type { Transcritor } from '../../src/transcricao/whisper.js';
import type { Conexao, EstadoWhatsapp } from '../../src/whatsapp/tipos.js';
import { transcritorFalso } from './transcritor-falso.js';

export const AGORA = new Date('2026-12-01T21:00:00Z');

export type ConexaoFalsa = Conexao & { chamadas: { metodo: string; args: unknown[] }[] };

type Parcial = Omit<Partial<Conexao>, 'estado'> & {
  estado?: EstadoWhatsapp;
  /** Porcentagem da sincronização (padrão null). */
  progresso?: number | null;
  /** Epoch em segundos (padrão null). */
  ultimaSincronizacao?: number | null;
};

/**
 * Conexão de mentira: por padrão pronta, e `garantirAtualizado` diz que está atualizado.
 * Cada método chamado entra em `chamadas`; `parcial` troca qualquer método.
 */
export function conexaoFalsa(parcial: Parcial = {}): ConexaoFalsa {
  const { estado = 'pronto', progresso = null, ultimaSincronizacao = null, ...metodos } = parcial;
  const chamadas: ConexaoFalsa['chamadas'] = [];
  const padrao: Conexao = {
    estado: () => ({ estado, progresso, ultimaSincronizacao }),
    garantirAtualizado: async () => ({ atualizado: true, dadosAte: null }),
    enviarTexto: async () => ({ id: 'ENVIADA1' }),
    marcarLidas: async () => {},
    baixarMidia: async () => new Uint8Array(),
    numeroNoWhatsapp: async (d) => ({ existe: true, jid: `${d}@s.whatsapp.net` }),
    parearPorCodigo: async () => 'ABCD-EFGH',
    qrAtual: () => null,
    iniciarPareamentoQr: async () => {},
    desconectar: async () => ({ saiuDoCelular: true }),
    fechar: async () => {},
  };
  const conexao: Record<string, unknown> = { chamadas };
  for (const nome of Object.keys(padrao) as (keyof Conexao)[]) {
    const impl = ((metodos as Partial<Conexao>)[nome] ?? padrao[nome]) as (...a: unknown[]) => unknown;
    conexao[nome] = (...args: unknown[]) => {
      chamadas.push({ metodo: nome, args });
      return impl(...args);
    };
  }
  return conexao as unknown as ConexaoFalsa;
}

/** Dependências das ferramentas com relógio fixo em 2026-12-01T21:00:00Z. */
export function deps(armazem: Armazem, conexao: Conexao = conexaoFalsa(), transcritor: Transcritor = transcritorFalso()): Deps {
  return { armazem, conexao, transcritor, agora: () => AGORA, pastaDados: mkdtempSync(path.join(os.tmpdir(), 'mcp-wa-teste-')) };
}
