import { EventEmitter } from 'node:events';
import type { SocketMinimo } from '../../src/whatsapp/tipos.js';

export type Chamada = { metodo: string; args: any[] };

/**
 * Socket do Baileys de mentira: guarda as chamadas em `enviados` e deixa o teste emitir eventos.
 * Como o real, `end()` e `logout()` emitem `connection.update` com `close` (a conexão precisa
 * ignorar os fechamentos que ela mesma pediu).
 */
export function socketFalso(): { sock: SocketMinimo; emitir(evento: string, dados: unknown): void; enviados: Chamada[] } {
  const ev = new EventEmitter();
  const enviados: Chamada[] = [];
  let fechado = false;
  const fechar = (statusCode?: number) => {
    if (fechado) return;
    fechado = true;
    const error = statusCode ? Object.assign(new Error('fechado'), { output: { statusCode } }) : undefined;
    ev.emit('connection.update', { connection: 'close', lastDisconnect: { error, date: new Date() } });
  };
  const registrar = (metodo: string, args: any[]) => enviados.push({ metodo, args });

  const sock = {
    ev,
    end: async (...args: any[]) => { registrar('end', args); fechar(); },
    logout: async (...args: any[]) => { registrar('logout', args); fechar(401); },
    requestPairingCode: async (...args: any[]) => { registrar('requestPairingCode', args); return 'ABCDEFGH'; },
    sendMessage: async (...args: any[]) => { registrar('sendMessage', args); return { key: { id: 'ENVIADA1' } }; },
    readMessages: async (...args: any[]) => { registrar('readMessages', args); },
    onWhatsApp: async (...args: any[]) => {
      registrar('onWhatsApp', args);
      return [{ jid: `${args[0]}@s.whatsapp.net`, exists: true }];
    },
    updateMediaMessage: async (m: any) => { registrar('updateMediaMessage', [m]); return m; },
  } as unknown as SocketMinimo;

  return { sock, emitir: (evento, dados) => ev.emit(evento, dados), enviados };
}
