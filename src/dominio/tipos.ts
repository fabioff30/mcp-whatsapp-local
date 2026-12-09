import type { TipoMensagem } from './mensagens.js';

export type LinhaMensagem = {
  jid: string;
  id: string;
  deMim: boolean;
  participante: string | null;
  pushName: string | null;
  ts: number;
  tipo: TipoMensagem;
  /** proto.IMessage em JSON */
  conteudo: Record<string, any> | null;
  /** remoteJidAlt / participantAlt */
  jidAlt: string | null;
};

export type LinhaConversa = {
  jid: string;
  jidAlt: string | null;
  nome: string | null;
  naoLidas: number;
  ultimaTs: number;
  grupo: boolean;
  arquivada: boolean;
  ultima: LinhaMensagem | null;
};

export type LinhaContato = {
  jid: string;
  jidAlt: string | null;
  nome: string | null;
  pushName: string | null;
};
