import { describe, expect, it } from 'vitest';
import { FERRAMENTAS } from '../../src/ferramentas/index.js';
import { AVISO_TERCEIROS } from '../../src/ferramentas/base.js';
import { armazemDoHistorico, armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { conexaoFalsa, deps } from '../ajuda/conexao-falsa.js';
import { linha } from '../ajuda/linhas.js';

const LID = '111111111111111@lid';

describe('buscar_mensagens', () => {
  it('descrição avisa sobre terceiros e áudios, e não fala de varredura', () => {
    const f = FERRAMENTAS.find((x) => x.nome === 'buscar_mensagens')!;
    expect(f.descricao).toContain(AVISO_TERCEIROS);
    expect(f.descricao).toContain('Inclui áudios já transcritos; os não transcritos ficam de fora.');
    expect(f.descricao).not.toMatch(/varredura|teto/i);
    expect(f.anotacoes.readOnlyHint).toBe(true);
  });

  it('acha o termo ignorando acento e caixa, inclusive em legenda', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = (await chamar('buscar_mensagens', { termo: 'orçamento' })).json;
    expect(r.resultados.map((x: any) => x.id)).toEqual(['M10', 'M09']);
    expect(r.resultados[1]).toEqual({
      jid: LID,
      conversa_nome: 'Contato A',
      id: 'M09',
      autor: 'Contato A',
      data: '01/12/2026 17:44',
      trecho: 'Segue o ORCAMENTO revisado',
    });
  });

  it('período padrão: 30 dias antes de agora', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = (await chamar('buscar_mensagens', { termo: 'x1' })).json;
    expect(r.periodo).toEqual({ desde: '01/11/2026 18:00', ate: '01/12/2026 18:00' });
  });

  it('período explícito em dias de Brasília', async () => {
    const jid = '5584900000050@s.whatsapp.net';
    const em = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const a = armazemSemeado({
      conversas: [{ jid, ultimaTs: em('2026-12-01T12:00:00Z') }],
      mensagens: [
        linha({ jid, id: 'antes', ts: em('2026-11-30T02:59:59Z'), conteudo: { conversation: 'pedido antes' } }),
        linha({ jid, id: 'dentro', ts: em('2026-11-30T03:00:00Z'), conteudo: { conversation: 'pedido dentro' } }),
        linha({ jid, id: 'depois', ts: em('2026-12-01T03:00:00Z'), conteudo: { conversation: 'pedido depois' } }),
      ],
    });
    const { chamar } = await conectar(deps(a));
    const r = (await chamar('buscar_mensagens', { termo: 'pedido', desde: '2026-11-30', ate: '2026-11-30' })).json;
    expect(r.periodo).toEqual({ desde: '30/11/2026 00:00', ate: '30/11/2026 23:59' });
    expect(r.resultados.map((x: any) => x.id)).toEqual(['dentro']);
  });

  it('período maior que 180 dias é aceito', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = await chamar('buscar_mensagens', { termo: 'orçamento', desde: '2025-01-01', ate: '2026-12-01' });
    expect(r.erro).toBe(false);
    expect(r.json.resultados.map((x: any) => x.id)).toEqual(['M10', 'M09']);
    expect(r.json.periodo.desde).toBe('01/01/2025 00:00');
  });

  it('historico_desde aparece quando o período começa antes do histórico', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const antes = (await chamar('buscar_mensagens', { termo: 'orçamento', desde: '2026-01-01' })).json;
    // Mensagem mais antiga do fixture: 1795985131 (29/11/2026 17:45 em Brasília).
    expect(antes.historico_desde).toBe('29/11/2026 17:45');
    const dentro = (await chamar('buscar_mensagens', { termo: 'orçamento', desde: '2026-11-30' })).json;
    expect(dentro.historico_desde).toBeUndefined();
  });

  it('desde depois de ate dá ErroEntrada', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = await chamar('buscar_mensagens', { termo: 'orçamento', desde: '2026-12-01', ate: '2026-11-01' });
    expect(r.erro).toBe(true);
    expect(r.texto).toMatch(/desde.*ate/);
  });

  it('restringe a uma conversa, também pelo número', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    expect((await chamar('buscar_mensagens', { termo: 'maria', conversa: LID })).json.resultados).toEqual([]);
    const r = (await chamar('buscar_mensagens', { termo: 'orçamento', conversa: '5584900000001' })).json;
    expect(r.resultados.map((x: any) => x.id)).toEqual(['M10', 'M09']);
  });

  it('respeita o limite', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    expect((await chamar('buscar_mensagens', { termo: 'orçamento', limite: 1 })).json.resultados).toHaveLength(1);
    expect((await chamar('buscar_mensagens', { termo: 'orçamento', limite: 51 })).erro).toBe(true);
  });

  it('exige ao menos 2 caracteres', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    expect((await chamar('buscar_mensagens', { termo: 'o' })).erro).toBe(true);
  });

  it('áudio só entra na busca depois de transcrito', async () => {
    const a = armazemDoHistorico();
    const { chamar } = await conectar(deps(a));
    expect((await chamar('buscar_mensagens', { termo: 'fornecedor' })).json.resultados).toHaveLength(0);
    a.gravarTranscricao({ id: 'M08', jid: LID, texto: 'Falei com o fornecedor ontem', modelo: 'small' });
    const r = (await chamar('buscar_mensagens', { termo: 'fornecedor' })).json;
    expect(r.resultados).toEqual([
      { jid: LID, conversa_nome: 'Contato A', id: 'M08', autor: 'Contato A', data: '01/12/2026 17:43', trecho: 'Falei com o fornecedor ontem' },
    ]);
  });

  it('termos com sintaxe de FTS5 não viram erro', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    for (const termo of ['"orçamento', 'orç*', '-orçamento', 'orçamento OR pode', 'NEAR(a b)', '(orçamento', '!!', 'a" OR "b']) {
      const r = await chamar('buscar_mensagens', { termo });
      expect(r.erro, termo).toBe(false);
      expect(Array.isArray(r.json.resultados), termo).toBe(true);
    }
  });

  it('sem atualizar mostra aviso com a data dos dados', async () => {
    const conexao = conexaoFalsa({ garantirAtualizado: async () => ({ atualizado: false, dadosAte: 1796157931 }) });
    const { chamar } = await conectar(deps(armazemDoHistorico(), conexao));
    const r = (await chamar('buscar_mensagens', { termo: 'orçamento' })).json;
    expect(r.aviso).toBe('Mostrando dados até 01/12/2026 17:45; não consegui atualizar agora.');
  });
});
