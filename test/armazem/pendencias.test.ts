import { describe, expect, it } from 'vitest';
import { armazemSemeado } from '../ajuda/armazem.js';
import { linha } from '../ajuda/linhas.js';

const A = '5584900000001@s.whatsapp.net';
const B = '5584900000002@s.whatsapp.net';
const G = '120363000000000001@g.us';
const T = 1796154331;
const q = (extra: Record<string, any> = {}) => ({
  gte: 0, lte: 2e9, incluirGrupos: false, limiteConversas: 10, mensagensPorConversa: 10, ...extra,
});
const conv = (jid: string, extra: Record<string, any> = {}) => ({ jid, ultimaTs: T, ...extra });
const m = (jid: string, id: string, ts: number, deMim = false, conteudo: Record<string, any> = { conversation: id }) =>
  linha({ jid, id, ts, deMim, conteudo });

describe('Armazém: pendências', () => {
  it('conversa cuja última é minha não aparece', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [m(A, 'm1', T), m(A, 'm2', T + 1, true)],
    });
    expect(a.pendencias(q())).toEqual([]);
  });

  it('recebidas são as que vieram depois da minha última resposta', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [m(A, 'eu', T, true), m(A, 'r1', T + 10), m(A, 'r2', T + 20), m(A, 'r3', T + 30)],
    });
    const r = a.pendencias(q());
    expect(r).toHaveLength(1);
    expect(r[0].conversa.jid).toBe(A);
    expect(r[0].recebidas.map((x) => x.id)).toEqual(['r1', 'r2', 'r3']);
    expect(r[0].esperandoDesde).toBe(T + 10);
  });

  it('sem nenhuma resposta minha, todas contam', () => {
    const a = armazemSemeado({ conversas: [conv(A)], mensagens: [m(A, 'r1', T), m(A, 'r2', T + 1)] });
    const r = a.pendencias(q());
    expect(r[0].recebidas.map((x) => x.id)).toEqual(['r1', 'r2']);
    expect(r[0].esperandoDesde).toBe(T);
  });

  it('reação depois da minha resposta não torna pendente', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [
        m(A, 'r1', T), m(A, 'eu', T + 1, true),
        m(A, 'rea', T + 2, false, { reactionMessage: { text: '👍' } }),
      ],
    });
    expect(a.pendencias(q())).toEqual([]);
  });

  it('mensagem apagada não conta como última', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [m(A, 'r1', T), m(A, 'eu', T + 1, true), m(A, 'r2', T + 2)],
    });
    a.apagarMensagem(A, 'r2');
    expect(a.pendencias(q())).toEqual([]);
  });

  it('reações não entram em recebidas', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [m(A, 'r1', T), m(A, 'rea', T + 1, false, { reactionMessage: { text: '👍' } }), m(A, 'r2', T + 2)],
    });
    expect(a.pendencias(q())[0].recebidas.map((x) => x.id)).toEqual(['r1', 'r2']);
  });

  it('grupo só com incluirGrupos', () => {
    const a = armazemSemeado({ conversas: [conv(G)], mensagens: [m(G, 'g1', T)] });
    expect(a.pendencias(q())).toEqual([]);
    expect(a.pendencias(q({ incluirGrupos: true })).map((p) => p.conversa.jid)).toEqual([G]);
  });

  it('arquivada nunca aparece', () => {
    const a = armazemSemeado({ conversas: [conv(A, { arquivada: true })], mensagens: [m(A, 'r1', T)] });
    expect(a.pendencias(q())).toEqual([]);
    expect(a.pendencias(q({ incluirGrupos: true }))).toEqual([]);
  });

  it('a última precisa estar no período', () => {
    const a = armazemSemeado({ conversas: [conv(A)], mensagens: [m(A, 'r1', T)] });
    expect(a.pendencias(q({ gte: T + 1 }))).toEqual([]);
    expect(a.pendencias(q({ lte: T - 1 }))).toEqual([]);
    expect(a.pendencias(q({ gte: T, lte: T }))).toHaveLength(1);
  });

  it('ordena por quem espera há mais tempo e corta em limiteConversas', () => {
    const a = armazemSemeado({
      conversas: [conv(A), conv(B)],
      mensagens: [m(A, 'a1', T + 500), m(B, 'b1', T + 100)],
    });
    expect(a.pendencias(q()).map((p) => p.conversa.jid)).toEqual([B, A]);
    expect(a.pendencias(q({ limiteConversas: 1 })).map((p) => p.conversa.jid)).toEqual([B]);
  });

  it('corta mensagensPorConversa mantendo as mais recentes em ordem cronológica', () => {
    const a = armazemSemeado({
      conversas: [conv(A)],
      mensagens: [1, 2, 3, 4, 5].map((i) => m(A, `r${i}`, T + i)),
    });
    const r = a.pendencias(q({ mensagensPorConversa: 2 }));
    expect(r[0].recebidas.map((x) => x.id)).toEqual(['r4', 'r5']);
    expect(r[0].esperandoDesde).toBe(T + 1);
  });
});
