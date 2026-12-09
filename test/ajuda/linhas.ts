import { classificar } from '../../src/dominio/mensagens.js';
import type { LinhaMensagem } from '../../src/dominio/tipos.js';

/** Monta uma LinhaMensagem de teste; o tipo vem do conteúdo, salvo se informado. */
export function linha(parcial: Partial<LinhaMensagem> = {}): LinhaMensagem {
  const conteudo = parcial.conteudo ?? { conversation: 'oi' };
  return {
    jid: '5584900000001@s.whatsapp.net',
    id: 'M1',
    deMim: false,
    participante: null,
    pushName: null,
    ts: 1796154331,
    tipo: classificar(conteudo).tipo,
    conteudo,
    jidAlt: null,
    ...parcial,
  };
}

/** Registro de mensagem no formato dos fixtures (chave, pushName, conteúdo e timestamp). */
export type RegistroFixture = {
  key: { id: string; fromMe: boolean; remoteJid: string; participant: string; remoteJidAlt: string | null };
  pushName: string | null;
  message: Record<string, any> | null;
  messageTimestamp: number;
};

export function daRegistro(r: RegistroFixture): LinhaMensagem {
  return linha({
    jid: r.key.remoteJid,
    id: r.key.id,
    deMim: r.key.fromMe,
    participante: r.key.participant || null,
    pushName: r.pushName,
    ts: r.messageTimestamp,
    conteudo: r.message,
    jidAlt: r.key.remoteJidAlt,
  });
}
