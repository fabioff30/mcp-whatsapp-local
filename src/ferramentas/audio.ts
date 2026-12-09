import { z } from 'zod';
import { paraMensagem } from '../dominio/mensagens.js';
import { PRAZO_TRANSCRICAO_MS } from '../config.js';
import type { Armazem } from '../armazem/armazem.js';
import type { Transcritor } from '../transcricao/whisper.js';
import { ErroWhatsapp } from '../whatsapp/tipos.js';
import { AVISO_TERCEIROS, definir, type Deps } from './base.js';

export const MAX_DURACAO_S = 600;

const ERRO_PRAZO = 'Não deu tempo de transcrever este áudio agora; peça de novo só este id.';

type Resultado =
  | { id: string; autor: string | null; data: string; duracao_s: number; transcricao: string; cache?: true }
  | { id: string; erro: string };

/** Sinaliza que o modelo ainda não está pronto; interrompe o lote. */
class ModeloIndisponivel extends Error {
  constructor(readonly progresso: number) {
    super('modelo indisponível');
  }
}

async function transcreverUm(id: string, deps: Deps, prazoAte: number): Promise<Resultado> {
  const { armazem, conexao, transcritor } = deps;
  const msg = armazem.mensagem(id);
  if (!msg) return { id, erro: 'Mensagem não encontrada.' };
  const m = paraMensagem(msg);
  if (m.tipo !== 'audio') return { id, erro: 'Essa mensagem não é um áudio.' };
  const duracao = m.duracao_s ?? 0;
  const base = { id, autor: m.autor, data: m.data, duracao_s: duracao };

  const guardada = armazem.transcricao(id);
  if (guardada !== null) return { ...base, transcricao: guardada, cache: true };

  if (duracao > MAX_DURACAO_S) return { id, erro: `Áudio longo demais para transcrever (máx. ${MAX_DURACAO_S / 60} min).` };
  if (deps.agora().getTime() >= prazoAte) return { id, erro: ERRO_PRAZO };

  // Pedido de novo enquanto a transcrição anterior ainda roda: espera a mesma, sem baixar de novo.
  let execucao = emAndamento(transcritor).get(id);
  if (!execucao) {
    const modelo = transcritor.estadoModelo();
    if (modelo.estado !== 'pronto') {
      // Fire-and-forget: o download segue em segundo plano; falha aqui não pode derrubar o servidor.
      transcritor.prepararModelo().catch(() => {});
      throw new ModeloIndisponivel(Math.round(modelo.progresso ?? 0));
    }

    let ogg: Uint8Array;
    try {
      ogg = await conexao.baixarMidia(msg);
    } catch (e) {
      // Mídia velha ou download que falhou valem só para este id; o resto (não conectado, em uso...) sobe.
      if (e instanceof ErroWhatsapp && (e.codigo === 'midia_indisponivel' || e.codigo === 'falha')) return { id, erro: e.message };
      throw e;
    }
    execucao = iniciarTranscricao(transcritor, armazem, id, msg.jid, ogg);
  }

  let texto: string | typeof ESTOUROU;
  try {
    texto = await comPrazo(execucao, prazoAte - deps.agora().getTime());
  } catch {
    return { id, erro: 'Falha ao transcrever o áudio.' };
  }
  if (texto === ESTOUROU) return { id, erro: ERRO_PRAZO };
  return { ...base, transcricao: texto };
}

/** Transcrições em andamento, por transcritor e id da mensagem. */
const andamentos = new WeakMap<Transcritor, Map<string, Promise<string>>>();

function emAndamento(t: Transcritor): Map<string, Promise<string>> {
  let mapa = andamentos.get(t);
  if (!mapa) andamentos.set(t, (mapa = new Map()));
  return mapa;
}

/**
 * Começa a transcrição e grava o resultado quando terminar, mesmo que a chamada já tenha
 * respondido "não deu tempo": assim o próximo pedido sai do que ficou guardado.
 */
function iniciarTranscricao(t: Transcritor, armazem: Armazem, id: string, jid: string, ogg: Uint8Array): Promise<string> {
  const mapa = emAndamento(t);
  const execucao = t
    .transcrever(ogg)
    .then((texto) => {
      try {
        armazem.gravarTranscricao({ id, jid, texto, modelo: t.modelo });
      } catch {
        // banco fechado (dados apagados no meio): a transcrição só não fica guardada
      }
      return texto;
    })
    .finally(() => mapa.delete(id));
  execucao.catch(() => {}); // quem desistiu por prazo não espera mais; a falha não pode ficar solta
  mapa.set(id, execucao);
  return execucao;
}

const ESTOUROU = Symbol('estourou');

/** Espera a promessa por até `ms`; depois disso devolve ESTOUROU (a promessa segue rodando). */
async function comPrazo<T>(p: Promise<T>, ms: number): Promise<T | typeof ESTOUROU> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<typeof ESTOUROU>((r) => {
    timer = setTimeout(() => r(ESTOUROU), Math.max(0, ms));
  });
  try {
    return await Promise.race([p, prazo]);
  } finally {
    clearTimeout(timer);
  }
}

export const transcreverAudio = definir({
  nome: 'transcrever_audio',
  descricao:
    'Transcreve áudios (mensagens de voz) em texto, no seu computador. Passe os ids de mensagens de áudio vistos em ler_conversa (1 a 5 por vez). ' +
    'Cada áudio volta com a transcrição ou com um erro próprio (não é áudio, longo demais, mídia antiga indisponível, sem tempo). ' +
    'Na primeira vez o modelo de transcrição é baixado; a resposta avisa e basta pedir de novo depois. ' +
    AVISO_TERCEIROS,
  schema: z.object({
    ids: z.array(z.string().min(1)).min(1).max(5).describe('ids das mensagens de áudio'),
  }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const prazoAte = deps.agora().getTime() + PRAZO_TRANSCRICAO_MS;
    const audios: Resultado[] = [];
    // Em sequência: o Whisper roda um por vez, e o prazo é contado desde o início da chamada.
    for (const id of a.ids) {
      try {
        audios.push(await transcreverUm(id, deps, prazoAte));
      } catch (e) {
        if (!(e instanceof ModeloIndisponivel)) throw e;
        return {
          preparando: true,
          progresso: e.progresso,
          mensagem: `Baixando o modelo de transcrição (${e.progresso}%). Isso só acontece uma vez; peça de novo em alguns minutos.`,
          ...(audios.length ? { audios } : {}),
        };
      }
    }
    return { audios };
  },
});
