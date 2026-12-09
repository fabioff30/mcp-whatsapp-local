import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { abrirBanco } from './armazem/banco.js';
import { Armazem } from './armazem/armazem.js';
import { garantirPasta, modeloWhisper, pastaDeDados } from './config.js';
import type { Deps } from './ferramentas/base.js';
import { criarTranscritorLocal, type Transcritor } from './transcricao/whisper.js';
import { criarConexao, type OpcoesConexao } from './whatsapp/conexao.js';
import type { Conexao } from './whatsapp/tipos.js';

type Partes = {
  db: DatabaseSync;
  armazem: Armazem;
  conexao: Conexao;
  transcritor: Transcritor;
  /** Identidade (dispositivo e inode) do dados.db aberto, para notar quando outro app o apaga. */
  arquivo: string | null;
  /**
   * Sem pasta de dados (outro app a apagou): banco em memória, vazio, só para responder "não
   * conectado" sem recriar nada no disco.
   */
  provisoria: boolean;
  /** Chamadas de ferramenta que começaram com estas partes e ainda não terminaram. */
  usos: number;
  /** Trocadas por outras: fecham quando a última chamada que as usa terminar. */
  aposentada: boolean;
};

/** Dispositivo e inode do arquivo, ou null se ele não existe. */
function identidade(caminho: string): string | null {
  try {
    const st = statSync(caminho, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch {
    return null;
  }
}

/** Para testes: trocar o socket do Baileys por um falso. */
export type OpcoesMontar = { criarSocket?: OpcoesConexao['criarSocket'] };

/**
 * Monta as dependências reais: pasta de dados, banco, armazém, conexão (que só conecta quando uma
 * ferramenta pede) e transcritor.
 *
 * `desconectar(true)` fecha e apaga o banco e deixa aquela conexão inutilizada. Como o processo
 * segue no ar, tudo é reaberto (com um banco novo) no próximo uso: `deps.armazem` e
 * `deps.transcritor` são getters e `deps.conexao` repassa para a conexão da vez. As ferramentas
 * leem `deps` a cada chamada, então passam a usar as partes novas sem saber de nada.
 *
 * Outro app (outro processo) também pode apagar os dados. Aqui o banco aberto continuaria
 * apontando para o arquivo apagado (macOS e Linux deixam usar até fechar). Por isso, a cada uso,
 * se o dados.db sumiu ou é outro arquivo, as partes são trocadas:
 *
 * - Chamadas novas pegam as partes novas na hora. Cada chamada que já estava em curso (dentro de
 *   `deps.usar`) fica presa às partes com que começou (banco, armazém e conexão) até acabar, e
 *   as partes velhas só fecham quando a última dessas chamadas termina. Ela não quebra com um
 *   banco fechado, mas também não vê dados novos: o que o outro app apagou (a sessão, por
 *   exemplo) já sumiu do banco velho, então a resposta costuma ser "não conectado". A exceção é
 *   conectar, que passa a chamada para partes novas, com pasta de verdade.
 * - Se a pasta inteira sumiu (o `desinstalar` de outro app), nada é recriado: as partes novas são
 *   provisórias (banco em memória) e respondem "não conectado". Só conectar o WhatsApp cria a
 *   pasta de novo.
 */
export function montarDeps(
  env: NodeJS.ProcessEnv = process.env,
  opcoes: OpcoesMontar = {},
): { deps: Deps; fechar(): Promise<void> } {
  const pasta = pastaDeDados(env);
  const modelo = modeloWhisper(env);
  const caminhoDb = path.join(pasta, 'dados.db');

  const novasPartes = (db: DatabaseSync, provisoria: boolean): Partes => {
    const armazem = new Armazem(db);
    return {
      db,
      armazem,
      conexao: criarConexao({ armazem, db, pasta, criarSocket: opcoes.criarSocket }),
      transcritor: criarTranscritorLocal({ pastaModelos: path.join(pasta, 'modelos'), modelo }),
      arquivo: provisoria ? null : identidade(caminhoDb),
      provisoria,
      usos: 0,
      aposentada: false,
    };
  };
  const abrir = (): Partes => {
    garantirPasta(pasta);
    return novasPartes(abrirBanco(caminhoDb), false);
  };
  const abrirProvisoria = (): Partes => novasPartes(abrirBanco(':memory:'), true);

  /**
   * Partes presas à chamada de ferramenta em curso (ver `deps.usar`). O que a chamada deixa
   * rodando depois de acabar (o vigia da página do QR, por exemplo) herda o contexto; por isso
   * `ativa`: com a chamada encerrada, a prisão não vale mais.
   */
  const presas = new AsyncLocalStorage<{ p: Partes; ativa: boolean }>();

  /** Aposentadas que ainda têm chamada em curso; `fechar()` fecha estas também. */
  const aposentadas = new Set<Partes>();

  /** Fecha conexão (soltando socket e trava; é síncrono por dentro) e banco. */
  const soltar = (p: Partes): void => {
    aposentadas.delete(p);
    void p.conexao.fechar().catch(() => {});
    try {
      p.db.close();
    } catch {
      // já fechado
    }
  };

  /** Tira as partes de uso: fecham já, ou quando a última chamada que as usa terminar. */
  const aposentar = (p: Partes): void => {
    if (atual === p) atual = null;
    p.aposentada = true;
    if (p.usos === 0) soltar(p);
    else aposentadas.add(p);
  };

  /** O banco aberto não é mais o da pasta (apagado ou trocado por outro app), ou a pasta voltou. */
  const desatualizadas = (p: Partes): boolean =>
    p.provisoria ? existsSync(pasta) : identidade(caminhoDb) !== p.arquivo;

  // Na partida a pasta é criada se faltar (primeiro uso).
  let atual: Partes | null = abrir();

  /** Uma chamada deixou de usar estas partes: se já foram trocadas e era a última, fecham. */
  const largarUso = (p: Partes): void => {
    p.usos--;
    if (p.aposentada && p.usos === 0) soltar(p);
  };

  /**
   * As partes da vez. Dentro de uma chamada (`deps.usar`), as presas a ela, enquanto o banco delas
   * estiver aberto. `criarPasta`: para quem precisa gravar de verdade (conectar); se as partes da
   * chamada são provisórias, a chamada passa para as novas.
   */
  const partes = (criarPasta = false): Partes => {
    const guardada = presas.getStore();
    const presa = guardada?.ativa ? guardada : undefined;
    if (presa && presa.p.db.isOpen && !(criarPasta && presa.p.provisoria)) return presa.p;
    if (atual && (desatualizadas(atual) || (criarPasta && atual.provisoria))) aposentar(atual);
    atual ??= criarPasta || existsSync(pasta) ? abrir() : abrirProvisoria();
    if (presa && presa.p !== atual) {
      const velha = presa.p;
      presa.p = atual;
      atual.usos++;
      largarUso(velha);
    }
    return atual;
  };
  const c = (): Conexao => partes().conexao;

  const conexao: Conexao = {
    estado: () => c().estado(),
    garantirAtualizado: () => c().garantirAtualizado(),
    enviarTexto: (jid, texto, citada) => c().enviarTexto(jid, texto, citada),
    marcarLidas: (jid, itens) => c().marcarLidas(jid, itens),
    baixarMidia: (m) => c().baixarMidia(m),
    numeroNoWhatsapp: (digitos) => c().numeroNoWhatsapp(digitos),
    // Parear grava a sessão: precisa da pasta de verdade, mesmo que outro app a tenha apagado.
    parearPorCodigo: (digitos) => partes(true).conexao.parearPorCodigo(digitos),
    qrAtual: () => c().qrAtual(),
    iniciarPareamentoQr: () => partes(true).conexao.iniciarPareamentoQr(),
    async desconectar(apagarDados) {
      const p = partes();
      try {
        return await p.conexao.desconectar(apagarDados);
      } finally {
        // Banco fechado (e apagado): o próximo uso abre tudo de novo. Vale também quando apagar os
        // arquivos falha depois de o banco já estar fechado (EBUSY/EPERM no Windows, com outro app
        // usando o dados.db); senão as ferramentas ficariam presas num banco fechado até reiniciar.
        // Se a conexão desistiu antes de mexer em algo (em_uso: outro app está com o WhatsApp), o
        // banco segue aberto e nada é trocado: as chamadas em curso continuam nele.
        if (apagarDados && !p.db.isOpen && !p.aposentada) aposentar(p);
      }
    },
    fechar: async () => {
      await atual?.conexao.fechar();
    },
  };

  const deps: Deps = {
    get armazem() {
      return partes().armazem;
    },
    get transcritor() {
      return partes().transcritor;
    },
    conexao,
    agora: () => new Date(),
    pastaDados: pasta,
    async usar(fn) {
      const presa = { p: partes(), ativa: true };
      presa.p.usos++;
      try {
        return await presas.run(presa, fn);
      } finally {
        presa.ativa = false;
        largarUso(presa.p);
      }
    },
  };

  /** Fecha as conexões (soltando a trava) e os bancos. Pode ser chamado mais de uma vez. */
  async function fechar(): Promise<void> {
    const todas = [...aposentadas, ...(atual ? [atual] : [])];
    atual = null;
    aposentadas.clear();
    let erro: unknown = null;
    for (const p of todas) {
      p.aposentada = true;
      try {
        await p.conexao.fechar();
      } catch (e) {
        erro ??= e;
      }
      try {
        p.db.close();
      } catch {
        // já fechado
      }
    }
    if (erro !== null) throw erro;
  }

  return { deps, fechar };
}
