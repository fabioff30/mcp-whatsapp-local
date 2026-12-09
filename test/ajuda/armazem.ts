import { abrirBanco } from '../../src/armazem/banco.js';
import { Armazem } from '../../src/armazem/armazem.js';
import type { LinhaContato, LinhaConversa, LinhaMensagem } from '../../src/dominio/tipos.js';

type Semente = {
  conversas?: (Partial<LinhaConversa> & { jid: string })[];
  contatos?: (Partial<LinhaContato> & { jid: string })[];
  mensagens?: LinhaMensagem[];
};

/** Armazém em memória, já com os dados informados. */
export function armazemSemeado(semente: Semente = {}): Armazem {
  const a = new Armazem(abrirBanco(':memory:'));
  if (semente.conversas) a.gravarConversas(semente.conversas);
  if (semente.contatos) a.gravarContatos(semente.contatos);
  if (semente.mensagens) a.gravarMensagens(semente.mensagens);
  return a;
}
