import type { WASocket } from 'baileys';
import type { LinhaMensagem } from '../dominio/tipos.js';

export type EstadoWhatsapp = 'nao_conectado' | 'sincronizando' | 'pronto' | 'em_uso_por_outro_app' | 'sessao_encerrada';

/** O que as ferramentas usam do WhatsApp. A implementação fica em `conexao.ts`. */
export interface Conexao {
  estado(): { estado: EstadoWhatsapp; progresso: number | null; ultimaSincronizacao: number | null };
  garantirAtualizado(): Promise<{ atualizado: boolean; dadosAte: number | null }>;
  enviarTexto(jid: string, texto: string, citada?: LinhaMensagem): Promise<{ id: string }>;
  marcarLidas(jid: string, itens: { id: string; participante: string | null }[]): Promise<void>;
  baixarMidia(m: LinhaMensagem): Promise<Uint8Array>;
  numeroNoWhatsapp(digitos: string): Promise<{ existe: boolean; jid: string | null }>;
  /** Devolve o código no formato "ABCD-EFGH". */
  parearPorCodigo(digitos: string): Promise<string>;
  /** Texto do QR, enquanto pareando por QR. */
  qrAtual(): string | null;
  iniciarPareamentoQr(): Promise<void>;
  /**
   * Tira este computador do WhatsApp e apaga a sessão (e, com `apagarDados`, os dados). Lança
   * `em_uso` sem apagar nada se outro app está usando o WhatsApp. `saiuDoCelular` false: o
   * celular pode não ter ficado sabendo (mostre LEMBRETE_CELULAR).
   */
  desconectar(apagarDados: boolean): Promise<{ saiuDoCelular: boolean }>;
  fechar(): Promise<void>;
}

/** Para quando o celular pode não ter ficado sabendo da saída. */
export const LEMBRETE_CELULAR =
  'Se este computador ainda aparecer no celular em Aparelhos conectados, toque nele e escolha Desconectar.';

export type CodigoErroWhatsapp = 'nao_conectado' | 'em_uso' | 'sessao_encerrada' | 'midia_indisponivel' | 'falha';

/** Erro da conexão; a mensagem já está pronta para o usuário e diz o que fazer. */
export class ErroWhatsapp extends Error {
  constructor(
    readonly codigo: CodigoErroWhatsapp,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = 'ErroWhatsapp';
  }
}

/** Parte do socket do Baileys que a conexão usa. Os testes trocam por um socket falso. */
export type SocketMinimo = Pick<
  WASocket,
  'ev' | 'end' | 'logout' | 'requestPairingCode' | 'sendMessage' | 'readMessages' | 'onWhatsApp' | 'updateMediaMessage'
>;
