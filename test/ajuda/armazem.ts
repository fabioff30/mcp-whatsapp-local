import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { abrirBanco } from '../../src/armazem/banco.js';
import { Armazem } from '../../src/armazem/armazem.js';
import { ligarSincronizador } from '../../src/whatsapp/sincronizador.js';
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

/**
 * Armazém semeado com `historico.json` (seis conversas) pelo sincronizador de verdade, mais
 * eventuais mensagens extras de `test/fixtures/eventos/<nome>.json` (ex.: 'edicao', 'revogacao'),
 * entregues como `messages.upsert` depois do histórico.
 */
export function armazemDoHistorico(extras: string[] = []): Armazem {
  const lerFixture = (nome: string) =>
    JSON.parse(readFileSync(new URL(`../fixtures/eventos/${nome}.json`, import.meta.url), 'utf8'));
  const a = armazemSemeado();
  const ev = new EventEmitter();
  ligarSincronizador(ev as any, a);
  ev.emit('messaging-history.set', lerFixture('historico'));
  for (const nome of extras) ev.emit('messages.upsert', { type: 'notify', messages: [lerFixture(nome)] });
  return a;
}
