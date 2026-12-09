import { z } from 'zod';
import type { LinhaContato, LinhaConversa } from '../dominio/tipos.js';
import { fimDoDia, formatarData, inicioDoDia } from '../dominio/datas.js';
import { ehGrupo, numeroDoJid } from '../dominio/jid.js';
import { paraMensagem } from '../dominio/mensagens.js';
import { encurtar } from '../dominio/texto.js';
import { AVISO_TERCEIROS, atualizar, definir } from './base.js';
import { DATA } from './periodo.js';
import { jidDaConversa } from './resolver.js';


/** Telefone da conversa: o próprio JID, ou o jid alternativo quando a conversa é @lid. */
export function numeroDoChat(c: Pick<LinhaConversa, 'jid' | 'jidAlt'>): string | null {
  return numeroDoJid(c.jid) ?? numeroDoJid(c.jidAlt);
}

/** Momento da última atividade, em segundos. */
function tsDaConversa(c: LinhaConversa): number {
  return c.ultimaTs || c.ultima?.ts || 0;
}

/** Nome do contato guardado para o jid da conversa (ou para o telefone dela). */
export function nomeDoContato(c: LinhaConversa, contatos: Map<string, LinhaContato>): string | null {
  const k = contatos.get(c.jid) ?? (c.jidAlt ? contatos.get(c.jidAlt) : undefined);
  return k?.nome?.trim() || k?.pushName?.trim() || null;
}

/** Nome para mostrar: o da conversa, o do contato, o telefone ou, por fim, o jid. */
export function nomeDaConversa(c: LinhaConversa, contatos: Map<string, LinhaContato>): string {
  return c.nome?.trim() || nomeDoContato(c, contatos) || numeroDoChat(c) || c.jid;
}

function paraConversa(c: LinhaConversa, contatos: Map<string, LinhaContato>) {
  const ultima = c.ultima;
  const ts = tsDaConversa(c);
  const numero = numeroDoChat(c);
  const m = ultima ? paraMensagem(ultima) : null;
  const trecho = m ? m.texto.trim() || `[${m.tipo}]` : null;
  return {
    jid: c.jid,
    nome: nomeDaConversa(c, contatos),
    grupo: ehGrupo(c.jid),
    numero,
    nao_lidas: c.naoLidas,
    ultima_data: ts ? formatarData(ts) : null,
    ultima_de_mim: !!ultima?.deMim,
    ultima_trecho: trecho === null ? null : encurtar(trecho, 80),
  };
}

export const listarConversas = definir({
  nome: 'listar_conversas',
  descricao:
    'Lista as conversas do seu WhatsApp, da mais recente para a mais antiga, com não lidas e um trecho da última mensagem. ' +
    'Use o campo jid nas outras ferramentas. ' + AVISO_TERCEIROS,
  schema: z.object({
    limite: z.number().int().min(1).max(100).default(30).describe('quantas conversas (padrão 30, máx. 100)'),
    pular: z.number().int().min(0).default(0).describe('quantas pular, para paginar'),
    apenas_nao_lidas: z.boolean().default(false).describe('só conversas com mensagens não lidas'),
    incluir_grupos: z.boolean().default(true).describe('incluir grupos (padrão true)'),
  }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const { aviso } = await atualizar(deps);
    const contatos = new Map(deps.armazem.contatos().map((c) => [c.jid, c]));
    const todos = deps.armazem
      .conversas()
      .filter((c) => (a.incluir_grupos ? true : !ehGrupo(c.jid)))
      .filter((c) => (a.apenas_nao_lidas ? c.naoLidas > 0 : true))
      .sort((x, y) => tsDaConversa(y) - tsDaConversa(x));
    const r: Record<string, unknown> = {
      total: todos.length,
      conversas: todos.slice(a.pular, a.pular + a.limite).map((c) => paraConversa(c, contatos)),
    };
    if (aviso) r.aviso = aviso;
    return r;
  },
});

export const lerConversa = definir({
  nome: 'ler_conversa',
  descricao:
    'Lê as mensagens de uma conversa em ordem cronológica (página 1 = as mais recentes). ' +
    'Aceita o jid de listar_conversas/buscar_contato ou um número com DDI. Áudios vêm com a dica de usar transcrever_audio. ' +
    AVISO_TERCEIROS,
  schema: z.object({
    conversa: z.string().min(1).describe('jid da conversa ou número com DDI'),
    limite: z.number().int().min(1).max(100).default(30).describe('mensagens por página (padrão 30, máx. 100)'),
    pagina: z.number().int().min(1).default(1).describe('1 = mais recentes'),
    desde: DATA.optional().describe('AAAA-MM-DD, dia inteiro em Brasília'),
    ate: DATA.optional().describe('AAAA-MM-DD, inclusive'),
  }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const { aviso } = await atualizar(deps);
    const { jid, origem } = jidDaConversa(a.conversa, deps.armazem);
    const comPeriodo = a.desde !== undefined || a.ate !== undefined;
    const segundos = (d: Date) => Math.floor(d.getTime() / 1000);
    const pagina = deps.armazem.mensagens({
      jid,
      pagina: a.pagina,
      limite: a.limite,
      ...(comPeriodo
        ? { gte: a.desde ? segundos(inicioDoDia(a.desde)) : 0, lte: a.ate ? segundos(fimDoDia(a.ate)) : segundos(deps.agora()) }
        : {}),
    });
    const mensagens = pagina.registros
      .map(paraMensagem)
      .sort((x, y) => x.ts - y.ts)
      .map(({ jid: _jid, ...resto }) => resto);
    const r: Record<string, unknown> = {
      jid,
      total: pagina.total,
      pagina: a.pagina,
      paginas: pagina.paginas,
      tem_mais: a.pagina < pagina.paginas,
      mensagens,
    };
    const avisos = [aviso];
    if (pagina.total === 0 && origem === 'numero') {
      avisos.push('Nenhuma mensagem para esse número; use buscar_contato ou listar_conversas para achar o jid da conversa.');
    }
    const texto = avisos.filter(Boolean).join(' ');
    if (texto) r.aviso = texto;
    return r;
  },
});
