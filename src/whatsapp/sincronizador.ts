import type { BaileysEventEmitter, Chat, ChatUpdate, Contact, WAMessage } from 'baileys';
import type { Armazem } from '../armazem/armazem.js';
import { ehGrupo } from '../dominio/jid.js';
import { classificar } from '../dominio/mensagens.js';
import type { LinhaContato, LinhaConversa, LinhaMensagem } from '../dominio/tipos.js';

type Conteudo = Record<string, any>;
type ConversaParcial = Partial<LinhaConversa> & { jid: string };

/** `messageStubType` de revogação no proto do WhatsApp (número ou nome do enum). */
const STUB_REVOKE = 1;
/** Envoltórios que o WhatsApp põe em volta de uma mensagem de protocolo. */
const ENVOLTORIOS = ['ephemeralMessage', 'editedMessage', 'deviceSentMessage'];

/** timestamp do Baileys (número, texto ou Long `{low, high}`) → segundos. */
export function paraSegundos(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v) || 0;
  if (typeof v === 'object' && 'low' in v) {
    const { low, high } = v as { low: number; high?: number };
    return (high ?? 0) * 4294967296 + (low >>> 0);
  }
  return 0;
}

const ignorado = (jid: string) => jid.endsWith('@broadcast');

/** `protocolMessage` do conteúdo, direto ou dentro de ephemeral/edited/deviceSent. */
function protocolo(conteudo: Conteudo | null | undefined): Conteudo | null {
  let atual = conteudo;
  for (let i = 0; i < 5 && atual; i++) {
    if (atual.protocolMessage) return atual.protocolMessage;
    atual = ENVOLTORIOS.map((k) => atual![k]?.message).find(Boolean);
  }
  return null;
}

/** WAMessage → linha do armazém; null para o que não é mensagem de conversa. */
export function deWAMessage(m: WAMessage): LinhaMensagem | null {
  const id = m.key?.id;
  const jid = m.key?.remoteJid;
  if (!id || !jid || jid === 'status@broadcast') return null;
  if (protocolo(m.message as Conteudo | null)) return null;
  const conteudo = (m.message ?? null) as Conteudo | null;
  return {
    jid,
    id,
    deMim: !!m.key.fromMe,
    participante: m.key.participant || null,
    pushName: m.pushName ?? null,
    ts: paraSegundos(m.messageTimestamp),
    tipo: classificar(conteudo).tipo,
    conteudo,
    jidAlt: (m.key as any).remoteJidAlt ?? (m.key as any).participantAlt ?? null,
  };
}

function deChat(c: Chat | ChatUpdate, absoluto: boolean): ConversaParcial | null {
  const jid = c.id;
  if (!jid || ignorado(jid)) return null;
  const r: ConversaParcial = { jid };
  if (absoluto && typeof c.unreadCount === 'number') r.naoLidas = Math.max(0, c.unreadCount);
  if (c.conversationTimestamp != null) r.ultimaTs = paraSegundos(c.conversationTimestamp);
  const nome = c.name ?? c.displayName;
  if (nome) r.nome = nome;
  const alt = jid.endsWith('@lid') ? c.pnJid : jid.endsWith('@s.whatsapp.net') ? c.lidJid : null;
  if (alt) r.jidAlt = alt;
  if (typeof c.archived === 'boolean') r.arquivada = c.archived;
  return r;
}

function deContato(c: Partial<Contact>): (Partial<LinhaContato> & { jid: string }) | null {
  if (!c.id) return null;
  const r: Partial<LinhaContato> & { jid: string } = { jid: c.id };
  const alt = c.id.endsWith('@lid') ? c.phoneNumber : c.id.endsWith('@s.whatsapp.net') ? c.lid : null;
  if (alt) r.jidAlt = alt;
  if (c.name) r.nome = c.name;
  if (c.notify) r.pushName = c.notify;
  return r;
}

/**
 * Liga os eventos do Baileys ao armazém. Tudo é idempotente: o mesmo evento duas vezes dá o mesmo
 * resultado. Devolve a função que desliga os ouvintes. Nada aqui registra texto de mensagem.
 *
 * Não lidas: `messages.upsert` (notify, de outra pessoa, mensagem ainda desconhecida) soma 1 e uma
 * mensagem minha zera. Em `chats.update` só o valor 0 é absoluto: o Baileys emite
 * `unreadCount: +1` (incremento) a cada mensagem nova, já contada pelo upsert, então positivos
 * são ignorados; em `chats.upsert` e no histórico o valor é absoluto.
 */
export function ligarSincronizador(
  ev: BaileysEventEmitter,
  armazem: Armazem,
  aoProgresso?: (p: number) => void,
  agora: () => number = Date.now,
): () => void {
  const marcarSincronizacao = () => armazem.gravarEstado('ultima_sincronizacao', String(agora()));

  /** Edição ou revogação vinda de um `protocolMessage`. */
  const aplicarProtocolo = (jid: string, p: Conteudo): void => {
    const alvo = p.key?.id;
    if (!alvo) return;
    if (p.editedMessage) armazem.editarMensagem(jid, alvo, p.editedMessage);
    else if (p.type === 0 || p.type === 'REVOKE') armazem.apagarMensagem(jid, alvo);
  };

  /**
   * Grava um lote de mensagens: conversas primeiro (somar/zerar não valem para conversa
   * desconhecida), depois as mensagens, e só então edições e revogações, que podem vir no mesmo
   * lote antes da mensagem original. Devolve as linhas que ainda não existiam.
   */
  const processarMensagens = (
    msgs: WAMessage[],
    atualizaUltima: (jid: string) => boolean,
  ): LinhaMensagem[] => {
    const linhas: LinhaMensagem[] = [];
    const protocolos: { jid: string; p: Conteudo }[] = [];
    for (const m of msgs) {
      const l = deWAMessage(m);
      if (l) { linhas.push(l); continue; }
      const jid = m.key?.remoteJid;
      const p = protocolo(m.message as Conteudo | null);
      if (jid && !ignorado(jid) && p) protocolos.push({ jid, p });
    }
    const vistas = new Set<string>();
    const novas = linhas.filter((l) => {
      const chave = `${l.jid}\u0000${l.id}`;
      if (vistas.has(chave)) return false;
      vistas.add(chave);
      return armazem.mensagem(l.id, l.jid) === null;
    });
    const conversas = new Map<string, ConversaParcial>();
    for (const l of linhas) {
      const c = conversas.get(l.jid) ?? { jid: l.jid };
      if (l.jidAlt && !ehGrupo(l.jid)) c.jidAlt = l.jidAlt;
      if (atualizaUltima(l.jid)) c.ultimaTs = Math.max(c.ultimaTs ?? 0, l.ts);
      conversas.set(l.jid, c);
    }
    armazem.gravarConversas([...conversas.values()]);
    armazem.gravarMensagens(linhas);
    for (const { jid, p } of protocolos) aplicarProtocolo(jid, p);
    if (linhas.length || protocolos.length) marcarSincronizacao();
    return novas;
  };

  const aoHistorico = (d: {
    chats?: Chat[]; contacts?: Contact[]; messages?: WAMessage[];
    lidPnMappings?: { lid: string; pn: string }[]; progress?: number | null;
  }) => {
    const chats = (d.chats ?? []).map((c) => deChat(c, true)).filter((c): c is ConversaParcial => !!c);
    armazem.gravarConversas(chats);
    const contatos = (d.contacts ?? []).map(deContato).filter((c): c is NonNullable<typeof c> => !!c);
    armazem.gravarContatos(contatos);
    const comTs = new Set(chats.filter((c) => c.ultimaTs !== undefined).map((c) => c.jid));
    processarMensagens(d.messages ?? [], (jid) => !comTs.has(jid));
    for (const { lid, pn } of d.lidPnMappings ?? []) armazem.mapearLid(lid, pn);
    if (typeof d.progress === 'number') {
      armazem.gravarEstado('sync_progresso', String(d.progress));
      aoProgresso?.(d.progress);
    }
  };

  const aoUpsert = ({ messages, type }: { messages: WAMessage[]; type: string }) => {
    const novas = processarMensagens(messages, () => type === 'notify');
    // Somar só o que é novo: a mesma mensagem entregue duas vezes não conta duas vezes.
    for (const l of novas) {
      if (l.deMim) armazem.zerarNaoLidas(l.jid);
      else if (type === 'notify' && l.tipo !== 'reacao') armazem.somarNaoLidas(l.jid, 1);
    }
  };

  const aoAtualizarMensagens = (us: { key: { remoteJid?: string | null; id?: string | null }; update: Partial<WAMessage> }[]) => {
    for (const { key, update } of us) {
      const jid = key?.remoteJid;
      const id = key?.id;
      if (!jid || !id || ignorado(jid)) continue;
      const conteudo = (update?.message ?? null) as Conteudo | null;
      const p = protocolo(conteudo);
      const stub = update?.messageStubType as unknown;
      if (p) aplicarProtocolo(jid, p);
      else if (conteudo?.editedMessage?.message) armazem.editarMensagem(jid, id, conteudo.editedMessage.message);
      else if (stub === STUB_REVOKE || stub === 'REVOKE') armazem.apagarMensagem(jid, id);
      else continue;
      marcarSincronizacao();
    }
  };

  const aoAtualizarChats = (cs: ChatUpdate[]) => {
    const lista: ConversaParcial[] = [];
    for (const c of cs) {
      // Só o 0 é absoluto; positivo é incremento já contado no upsert (ver comentário da função).
      const r = deChat(c, false);
      if (!r) continue;
      if (c.unreadCount === 0) r.naoLidas = 0;
      lista.push(r);
    }
    armazem.gravarConversas(lista);
  };

  const ouvintes: Record<string, (d: any) => void> = {
    'messaging-history.set': aoHistorico,
    'messages.upsert': aoUpsert,
    'messages.update': aoAtualizarMensagens,
    'chats.upsert': (cs: Chat[]) => {
      armazem.gravarConversas(cs.map((c) => deChat(c, true)).filter((c): c is ConversaParcial => !!c));
    },
    'chats.update': aoAtualizarChats,
    'chats.delete': (jids: string[]) => armazem.removerConversas(jids),
    'contacts.upsert': (cs: Contact[]) => {
      armazem.gravarContatos(cs.map(deContato).filter((c): c is NonNullable<typeof c> => !!c));
    },
    'contacts.update': (cs: Partial<Contact>[]) => {
      armazem.gravarContatos(cs.map(deContato).filter((c): c is NonNullable<typeof c> => !!c));
    },
    'lid-mapping.update': ({ lid, pn }: { lid: string; pn: string }) => armazem.mapearLid(lid, pn),
  };

  const ligados: [string, (d: any) => void][] = Object.entries(ouvintes).map(([nome, fn]) => {
    // Um erro num evento não pode derrubar o emissor; registra só o tipo do erro, nunca conteúdo.
    const seguro = (d: any) => {
      try { fn(d); } catch (e) {
        process.stderr.write(`[sincronizador] falha em ${nome}: ${(e as Error)?.name ?? 'erro'}\n`);
      }
    };
    (ev as any).on(nome, seguro);
    return [nome, seguro];
  });

  return () => { for (const [nome, fn] of ligados) (ev as any).off(nome, fn); };
}
