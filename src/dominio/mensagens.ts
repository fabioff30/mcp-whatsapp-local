import { formatarData } from './datas.js';
import type { LinhaMensagem } from './tipos.js';

export type TipoMensagem =
  | 'texto' | 'imagem' | 'video' | 'audio' | 'documento' | 'figurinha' | 'reacao'
  | 'contato' | 'localizacao' | 'enquete' | 'apagada' | 'outro';

export type Mensagem = {
  id: string;
  jid: string;
  de_mim: boolean;
  autor: string | null;
  data: string;
  ts: number;
  tipo: TipoMensagem;
  texto: string;
  duracao_s?: number;
  dica?: string;
};

type Classificacao = { tipo: TipoMensagem; texto: string; duracao_s?: number };

const juntar = (...partes: (string | null | undefined)[]) => partes.filter((p) => p && String(p).trim()).join(' ');

/** Extrai tipo e texto legível do conteúdo Baileys de uma mensagem. */
export function classificar(conteudo: Record<string, any> | null | undefined): Classificacao {
  const m = conteudo ?? {};
  if (typeof m.conversation === 'string') return { tipo: 'texto', texto: m.conversation };
  if (m.extendedTextMessage) return { tipo: 'texto', texto: m.extendedTextMessage.text ?? '' };
  if (m.imageMessage) return { tipo: 'imagem', texto: m.imageMessage.caption ?? '' };
  if (m.videoMessage) return { tipo: 'video', texto: m.videoMessage.caption ?? '' };
  if (m.audioMessage) return { tipo: 'audio', texto: '', duracao_s: Number(m.audioMessage.seconds ?? 0) };
  if (m.documentMessage || m.documentWithCaptionMessage) {
    const d = m.documentMessage ?? m.documentWithCaptionMessage?.message?.documentMessage ?? {};
    const nome = d.fileName ? `(${d.fileName})` : '';
    return { tipo: 'documento', texto: juntar(d.caption, nome) };
  }
  if (m.stickerMessage) return { tipo: 'figurinha', texto: '' };
  if (m.reactionMessage) return { tipo: 'reacao', texto: m.reactionMessage.text ?? '' };
  if (m.contactMessage) return { tipo: 'contato', texto: m.contactMessage.displayName ?? '' };
  if (m.contactsArrayMessage) return { tipo: 'contato', texto: m.contactsArrayMessage.displayName ?? '' };
  if (m.locationMessage || m.liveLocationMessage) {
    const l = m.locationMessage ?? m.liveLocationMessage;
    return { tipo: 'localizacao', texto: juntar(l.name, l.address) };
  }
  if (m.pollCreationMessage || m.pollCreationMessageV3 || m.pollUpdateMessage) {
    const p = m.pollCreationMessage ?? m.pollCreationMessageV3;
    return { tipo: 'enquete', texto: p?.name ?? '' };
  }
  const protocolo = m.protocolMessage ?? m.editedMessage?.message?.protocolMessage;
  if (protocolo) {
    if (protocolo.editedMessage) return classificar(protocolo.editedMessage);
    if (protocolo.type === 'REVOKE' || protocolo.type === 0) return { tipo: 'apagada', texto: '' };
    return { tipo: 'outro', texto: '' };
  }
  if (m.ephemeralMessage?.message) return classificar(m.ephemeralMessage.message);
  if (m.viewOnceMessage?.message) return classificar(m.viewOnceMessage.message);
  if (m.viewOnceMessageV2?.message) return classificar(m.viewOnceMessageV2.message);
  if (m.listMessage) return { tipo: 'outro', texto: juntar(m.listMessage.title, m.listMessage.description) };
  if (m.templateMessage) {
    const t = m.templateMessage.hydratedTemplate ?? m.templateMessage.hydratedFourRowTemplate ?? {};
    return { tipo: 'outro', texto: t.hydratedContentText ?? '' };
  }
  if (m.buttonsResponseMessage) return { tipo: 'texto', texto: m.buttonsResponseMessage.selectedDisplayText ?? '' };
  if (m.listResponseMessage) return { tipo: 'texto', texto: m.listResponseMessage.title ?? '' };
  return { tipo: 'outro', texto: '' };
}

/** Converte uma mensagem guardada na forma enxuta que as ferramentas devolvem. */
export function paraMensagem(l: LinhaMensagem): Mensagem {
  // Mensagem apagada guarda o conteúdo vazio; o tipo vem da linha.
  const c: Classificacao = l.tipo === 'apagada' ? { tipo: 'apagada', texto: '' } : classificar(l.conteudo);
  const autor = l.pushName?.trim() ? l.pushName.trim() : l.deMim ? 'eu' : l.participante || null;
  const m: Mensagem = {
    id: l.id,
    jid: l.jid,
    de_mim: l.deMim,
    autor,
    data: formatarData(l.ts),
    ts: l.ts,
    tipo: c.tipo,
    texto: c.texto,
  };
  if (c.tipo === 'audio') {
    m.duracao_s = c.duracao_s;
    m.dica = 'use transcrever_audio';
  }
  return m;
}
