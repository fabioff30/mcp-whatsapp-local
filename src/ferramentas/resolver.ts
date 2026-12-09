import type { Armazem } from '../armazem/armazem.js';
import { resolverConversa } from '../dominio/jid.js';

/**
 * JID da conversa para leitura. Para números e JIDs de telefone, procura a conversa guardada
 * (conversas novas ficam como @lid, com o telefone em jidAlt); sem conversa, usa o JID de telefone.
 * Se o mesmo número tem uma conversa antiga de telefone e uma nova @lid, vale a mais recente.
 */
export function jidDaConversa(entrada: string, armazem: Armazem): { jid: string; origem: 'jid' | 'numero' } {
  const r = resolverConversa(entrada);
  // JIDs @lid e de grupo passam direto. Um JID de telefone segue a mesma regra do número, para que
  // não se abra uma conversa paralela quando a guardada é a @lid.
  if (r.origem === 'jid' && !r.jid.endsWith('@s.whatsapp.net')) return r;
  return { jid: armazem.jidPorNumero(r.jid) ?? r.jid, origem: r.origem };
}
