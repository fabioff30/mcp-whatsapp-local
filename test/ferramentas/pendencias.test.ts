import { describe, expect, it } from 'vitest';
import { FERRAMENTAS } from '../../src/ferramentas/index.js';
import { AVISO_TERCEIROS } from '../../src/ferramentas/base.js';
import { armazemDoHistorico, armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { deps } from '../ajuda/conexao-falsa.js';
import { linha } from '../ajuda/linhas.js';

describe('pendencias', () => {
  it('descrição e anotações', () => {
    const f = FERRAMENTAS.find((x) => x.nome === 'pendencias')!;
    expect(f.descricao).toContain(AVISO_TERCEIROS);
    expect(f.descricao).toContain('transcrever_audio');
    expect(f.anotacoes.readOnlyHint).toBe(true);
  });

  it('padrão 7 dias, sem grupos', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = (await chamar('pendencias')).json;
    expect(r.periodo).toEqual({ desde: '24/11/2026 18:00', ate: '01/12/2026 18:00' });
    // Contato B e Grupo Família têm a última mensagem minha; Grupo Projetos fica de fora por ser grupo.
    expect(r.conversas.map((c: any) => c.nome)).toEqual(['Maria Souza', 'MARIA José', 'Contato A']);
    const comGrupos = (await chamar('pendencias', { incluir_grupos: true })).json;
    expect(comGrupos.conversas.map((c: any) => c.nome)).toContain('Grupo Projetos');
  });

  it('devolve esperando_desde formatado e mensagens em ordem, sem jid', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const contatoA = (await chamar('pendencias')).json.conversas.find((c: any) => c.nome === 'Contato A');
    expect(contatoA).toMatchObject({ jid: '111111111111111@lid', nao_lidas: 2, esperando_desde: '01/12/2026 17:43' });
    // Desde a minha última resposta (M04): o áudio, a imagem e o orçamento; a reação fica de fora.
    expect(contatoA.mensagens.map((m: any) => m.id)).toEqual(['M08', 'M09', 'M10']);
    expect(contatoA.mensagens[0]).toMatchObject({ tipo: 'audio', dica: 'use transcrever_audio' });
    expect(contatoA.mensagens.every((m: any) => m.jid === undefined)).toBe(true);
    const ts = contatoA.mensagens.map((m: any) => m.ts);
    expect(ts).toEqual([...ts].sort((a: number, b: number) => a - b));
  });

  it('respeita o período e os limites', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const so = (await chamar('pendencias', { desde: '2026-12-01' })).json;
    expect(so.conversas.map((c: any) => c.nome)).toEqual(['MARIA José', 'Contato A']);
    const curto = (await chamar('pendencias', { limite_conversas: 1, mensagens_por_conversa: 1 })).json;
    expect(curto.conversas).toHaveLength(1);
    const um = (await chamar('pendencias', { mensagens_por_conversa: 1 })).json.conversas.find((c: any) => c.nome === 'Contato A');
    expect(um.mensagens.map((m: any) => m.id)).toEqual(['M10']);
    expect((await chamar('pendencias', { limite_conversas: 51 })).erro).toBe(true);
    expect((await chamar('pendencias', { mensagens_por_conversa: 21 })).erro).toBe(true);
  });

  it('desde depois de ate dá ErroEntrada', async () => {
    const { chamar } = await conectar(deps(armazemDoHistorico()));
    const r = await chamar('pendencias', { desde: '2026-12-01', ate: '2026-11-01' });
    expect(r.erro).toBe(true);
    expect(r.texto).toMatch(/desde.*ate/);
  });

  it('conversa @lid sem nome usa o telefone do jidAlt', async () => {
    const lid = '999999999999999@lid';
    const pn = '5584900000042@s.whatsapp.net';
    const a = armazemSemeado({
      conversas: [{ jid: lid, jidAlt: pn, ultimaTs: 1796150000 }],
      mensagens: [linha({ jid: lid, jidAlt: pn, id: 'P1', ts: 1796150000, conteudo: { conversation: 'ainda aí?' } })],
    });
    const { chamar } = await conectar(deps(a));
    const r = (await chamar('pendencias')).json;
    expect(r.conversas.map((c: any) => c.nome)).toEqual(['5584900000042']);
  });
});
