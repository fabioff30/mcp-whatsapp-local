import { ErroEntrada } from './erros.js';

const SUFIXOS = ['@s.whatsapp.net', '@g.us', '@lid'];

export type ConversaResolvida = { jid: string; origem: 'jid' | 'numero' };

/** Aceita um JID completo ou um número com DDI e devolve o JID. */
export function resolverConversa(entrada: string): ConversaResolvida {
  const valor = (entrada ?? '').trim();
  if (valor.includes('@')) {
    if (!SUFIXOS.some((s) => valor.endsWith(s))) {
      throw new ErroEntrada('JID inválido: use um JID de listar_conversas/buscar_contato ou um número com DDI.');
    }
    return { jid: valor, origem: 'jid' };
  }
  if (!/^[\d\s()+.-]+$/.test(valor)) {
    throw new ErroEntrada('Informe um JID ou um número de telefone com DDI (ex.: 5584900000088).');
  }
  const digitos = valor.replace(/\D/g, '');
  if (digitos.length < 12) {
    throw new ErroEntrada('Número sem DDI: inclua o código do país (ex.: 5584900000088).');
  }
  return { jid: `${digitos}@s.whatsapp.net`, origem: 'numero' };
}

export function ehGrupo(jid: string): boolean {
  return jid.endsWith('@g.us');
}

/** Dígitos do telefone quando o JID é de telefone; senão null. */
export function numeroDoJid(jid: string | null | undefined): string | null {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null;
  return jid.slice(0, -'@s.whatsapp.net'.length);
}
