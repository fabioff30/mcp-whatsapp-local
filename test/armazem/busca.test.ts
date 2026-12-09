import { describe, expect, it } from 'vitest';
import { armazemSemeado } from '../ajuda/armazem.js';
import { linha } from '../ajuda/linhas.js';

const JID = '5584900000001@s.whatsapp.net';
const OUTRO = '5584900000002@s.whatsapp.net';
const T = 1796154331;
const q = (termo: string, extra: Record<string, any> = {}) => ({ termo, gte: 0, lte: 2e9, limite: 10, ...extra });

describe('Armazém: busca', () => {
  it('acha sem acento e sem caixa', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'A', conteudo: { conversation: 'Orçamento aprovado' } })] });
    expect(a.buscar(q('orcamento')).map((m) => m.id)).toEqual(['A']);
    expect(a.buscar(q('ORÇAMENTO')).map((m) => m.id)).toEqual(['A']);
  });

  it('acha por prefixo', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'A', conteudo: { conversation: 'Orçamento aprovado' } })] });
    expect(a.buscar(q('orçam')).map((m) => m.id)).toEqual(['A']);
  });

  it('devolve do mais recente para o mais antigo e respeita o limite', () => {
    const a = armazemSemeado({
      mensagens: [1, 2, 3].map((i) => linha({ id: `M${i}`, ts: T + i, conteudo: { conversation: 'contrato novo' } })),
    });
    expect(a.buscar(q('contrato')).map((m) => m.id)).toEqual(['M3', 'M2', 'M1']);
    expect(a.buscar(q('contrato', { limite: 2 })).map((m) => m.id)).toEqual(['M3', 'M2']);
  });

  it('respeita período e conversa', () => {
    const a = armazemSemeado({
      mensagens: [
        linha({ id: 'A', ts: T, conteudo: { conversation: 'proposta' } }),
        linha({ id: 'B', ts: T + 100, conteudo: { conversation: 'proposta' } }),
        linha({ id: 'C', jid: OUTRO, ts: T + 100, conteudo: { conversation: 'proposta' } }),
      ],
    });
    expect(a.buscar(q('proposta', { gte: T + 50 })).map((m) => m.id).sort()).toEqual(['B', 'C']);
    expect(a.buscar(q('proposta', { lte: T + 50 })).map((m) => m.id)).toEqual(['A']);
    expect(a.buscar(q('proposta', { jid: OUTRO })).map((m) => m.id)).toEqual(['C']);
  });

  it('exige a frase inteira, não só as palavras soltas', () => {
    const a = armazemSemeado({
      mensagens: [
        linha({ id: 'A', conteudo: { conversation: 'preço do plano' } }),
        linha({ id: 'B', ts: T + 1, conteudo: { conversation: 'plano com preço bom' } }),
      ],
    });
    expect(a.buscar(q('preco do plano')).map((m) => m.id)).toEqual(['A']);
  });

  it('acha texto de transcrição gravada', () => {
    const a = armazemSemeado({
      mensagens: [linha({ id: 'AUD', conteudo: { audioMessage: { seconds: 5 } } })],
    });
    expect(a.buscar(q('desconto'))).toEqual([]);
    a.gravarTranscricao({ id: 'AUD', jid: JID, texto: 'Pode dar um desconto?', modelo: 'small' });
    const r = a.buscar(q('DESCONTO'));
    expect(r.map((m) => m.id)).toEqual(['AUD']);
    expect(a.transcricao('AUD')).toBe('Pode dar um desconto?');
    expect(a.transcricao('NAO')).toBeNull();
  });

  it('regravar a transcrição não duplica nem deixa o texto antigo', () => {
    const a = armazemSemeado({
      mensagens: [linha({ id: 'AUD', conteudo: { audioMessage: { seconds: 5 } } })],
    });
    a.gravarTranscricao({ id: 'AUD', jid: JID, texto: 'primeira versão', modelo: 'small' });
    a.gravarTranscricao({ id: 'AUD', jid: JID, texto: 'segunda versão', modelo: 'base' });
    expect(a.buscar(q('versao')).map((m) => m.id)).toEqual(['AUD']);
    expect(a.buscar(q('primeira'))).toEqual([]);
    expect(a.transcricao('AUD')).toBe('segunda versão');
  });

  it('mensagem com texto e transcrição aparece uma vez só', () => {
    const a = armazemSemeado({
      mensagens: [linha({ id: 'AUD', conteudo: { audioMessage: { seconds: 5 } } })],
    });
    a.gravarTranscricao({ id: 'AUD', jid: JID, texto: 'olá mundo', modelo: 'small' });
    expect(a.buscar(q('mundo'))).toHaveLength(1);
  });

  it('apagar a mensagem tira a transcrição da busca', () => {
    const a = armazemSemeado({
      mensagens: [linha({ id: 'AUD', conteudo: { audioMessage: { seconds: 5 } } })],
    });
    a.gravarTranscricao({ id: 'AUD', jid: JID, texto: 'segredo', modelo: 'small' });
    a.apagarMensagem(JID, 'AUD');
    expect(a.buscar(q('segredo'))).toEqual([]);
  });

  it('termos com sintaxe FTS não quebram', () => {
    const a = armazemSemeado({ mensagens: [linha({ conteudo: { conversation: 'foo bar a b' } })] });
    for (const t of ['"', 'a"b', 'foo*', '-x', 'a OR b', 'NEAR(a b)', '(', '!!!', 'AND']) {
      expect(() => a.buscar({ termo: t, gte: 0, lte: 2e9, limite: 5 })).not.toThrow();
    }
  });

  it('só pontuação devolve []', () => {
    const a = armazemSemeado({ mensagens: [linha({ conteudo: { conversation: 'oi' } })] });
    expect(a.buscar(q('!!! ???'))).toEqual([]);
    expect(a.buscar(q(''))).toEqual([]);
  });
});
