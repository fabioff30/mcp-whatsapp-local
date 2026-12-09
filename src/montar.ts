import { statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { abrirBanco } from './armazem/banco.js';
import { Armazem } from './armazem/armazem.js';
import { garantirPasta, modeloWhisper, pastaDeDados } from './config.js';
import type { Deps } from './ferramentas/base.js';
import { criarTranscritorLocal, type Transcritor } from './transcricao/whisper.js';
import { criarConexao } from './whatsapp/conexao.js';
import type { Conexao } from './whatsapp/tipos.js';

type Partes = {
  db: DatabaseSync;
  armazem: Armazem;
  conexao: Conexao;
  transcritor: Transcritor;
  /** Identidade (dispositivo e inode) do dados.db aberto, para notar quando outro app o apaga. */
  arquivo: string | null;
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
 * se o dados.db sumiu ou é outro arquivo, as partes são reabertas.
 */
export function montarDeps(env: NodeJS.ProcessEnv = process.env): { deps: Deps; fechar(): Promise<void> } {
  const pasta = pastaDeDados(env);
  const modelo = modeloWhisper(env);

  const caminhoDb = path.join(pasta, 'dados.db');
  const abrir = (): Partes => {
    garantirPasta(pasta);
    const db = abrirBanco(caminhoDb);
    const armazem = new Armazem(db);
    return {
      db,
      armazem,
      conexao: criarConexao({ armazem, db, pasta }),
      transcritor: criarTranscritorLocal({ pastaModelos: path.join(pasta, 'modelos'), modelo }),
      arquivo: identidade(caminhoDb),
    };
  };

  let atual: Partes | null = abrir();
  const partes = (): Partes => {
    if (atual && identidade(caminhoDb) !== atual.arquivo) {
      // Apagado por outro app: solta o banco velho (o fechar da conexão é síncrono por dentro).
      const velho = atual;
      atual = null;
      void velho.conexao.fechar().catch(() => {});
      try {
        velho.db.close();
      } catch {
        // já fechado
      }
    }
    return (atual ??= abrir());
  };
  const c = (): Conexao => partes().conexao;

  const conexao: Conexao = {
    estado: () => c().estado(),
    garantirAtualizado: () => c().garantirAtualizado(),
    enviarTexto: (jid, texto, citada) => c().enviarTexto(jid, texto, citada),
    marcarLidas: (jid, itens) => c().marcarLidas(jid, itens),
    baixarMidia: (m) => c().baixarMidia(m),
    numeroNoWhatsapp: (digitos) => c().numeroNoWhatsapp(digitos),
    parearPorCodigo: (digitos) => c().parearPorCodigo(digitos),
    qrAtual: () => c().qrAtual(),
    iniciarPareamentoQr: () => c().iniciarPareamentoQr(),
    async desconectar(apagarDados) {
      const p = partes();
      try {
        return await p.conexao.desconectar(apagarDados);
      } finally {
        // Banco fechado (e apagado): o próximo uso abre tudo de novo. Vale também quando apagar os
        // arquivos falha depois de o banco já estar fechado (EBUSY/EPERM no Windows, com outro app
        // usando o dados.db); senão as ferramentas ficariam presas num banco fechado até reiniciar.
        if (apagarDados && atual === p) {
          atual = null;
          await p.conexao.fechar().catch(() => {});
          try {
            p.db.close();
          } catch {
            // já fechado
          }
        }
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
  };

  /** Fecha a conexão (soltando a trava) e o banco. Pode ser chamado mais de uma vez. */
  async function fechar(): Promise<void> {
    const p = atual;
    if (!p) return;
    atual = null;
    try {
      await p.conexao.fechar();
    } finally {
      try {
        p.db.close();
      } catch {
        // já fechado
      }
    }
  }

  return { deps, fechar };
}
