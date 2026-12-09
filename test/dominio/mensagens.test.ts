import { describe, expect, it } from 'vitest';
import { paraMensagem } from '../../src/dominio/mensagens.js';
import { daRegistro, linha, type RegistroFixture } from '../ajuda/linhas.js';
import mensagens from '../fixtures/mensagens.json' with { type: 'json' };
import grupo from '../fixtures/mensagens-grupo.json' with { type: 'json' };

const registros = mensagens as unknown as RegistroFixture[];
const porId = (id: string) => paraMensagem(daRegistro(registros.find((r) => r.key.id === id)!));

describe('paraMensagem', () => {
  it('nunca quebra com nenhum tipo do fixture', () => {
    expect(() => registros.map((r) => paraMensagem(daRegistro(r)))).not.toThrow();
    expect(() => (grupo as unknown as RegistroFixture[]).map((r) => paraMensagem(daRegistro(r)))).not.toThrow();
  });
  it('texto simples (conversation)', () => {
    expect(porId('M10')).toMatchObject({ id: 'M10', jid: '111111111111111@lid', de_mim: false, autor: 'Contato A', tipo: 'texto', texto: 'Orçamento aprovado, pode seguir', data: '01/12/2026 17:45', ts: 1796157931 });
  });
  it('texto estendido', () => {
    expect(porId('M04')).toMatchObject({ tipo: 'texto', texto: 'Combinado, te mando o link https://exemplo.com', de_mim: true });
  });
  it('imagem usa a legenda', () => {
    expect(porId('M09')).toMatchObject({ tipo: 'imagem', texto: 'Segue o ORCAMENTO revisado' });
  });
  it('áudio traz duração e dica', () => {
    expect(porId('M08')).toMatchObject({ tipo: 'audio', texto: '', duracao_s: 28, dica: 'use transcrever_audio' });
  });
  it('reação traz o emoji', () => {
    expect(porId('M07')).toMatchObject({ tipo: 'reacao', texto: '👍' });
  });
  it('mensagem apagada', () => {
    expect(porId('M06')).toMatchObject({ tipo: 'apagada', texto: '' });
  });
  it('mensagem editada mostra o texto novo', () => {
    expect(porId('M05')).toMatchObject({ tipo: 'texto', texto: 'Reunião remarcada para quinta' });
  });
  it('documento usa legenda e nome do arquivo', () => {
    expect(porId('M03')).toMatchObject({ tipo: 'documento', texto: 'Proposta comercial (proposta.pdf)' });
  });
  it('localização, enquete e figurinha', () => {
    expect(porId('M02')).toMatchObject({ tipo: 'localizacao', texto: 'Escritório' });
    expect(porId('M01')).toMatchObject({ tipo: 'enquete' });
    expect(porId('M00')).toMatchObject({ tipo: 'figurinha', texto: '' });
  });
  it('mensagem de grupo usa o pushName como autor', () => {
    const [g2, g1] = (grupo as unknown as RegistroFixture[]).map((r) => paraMensagem(daRegistro(r)));
    expect(g2).toMatchObject({ autor: 'Participante X', jid: '120363000000000001@g.us', texto: 'Bom dia, pessoal' });
    expect(g1).toMatchObject({ tipo: 'outro', texto: '' });
  });
  it('mensagem minha sem pushName usa "eu"', () => {
    expect(paraMensagem(linha({ deMim: true, pushName: null })).autor).toBe('eu');
  });
  it('sem pushName, o autor é o participante', () => {
    expect(paraMensagem(linha({ participante: '5584900000009@s.whatsapp.net', pushName: null })).autor).toBe('5584900000009@s.whatsapp.net');
  });
  it('sem pushName, sem participante e de outra pessoa, o autor é nulo', () => {
    expect(paraMensagem(linha()).autor).toBeNull();
  });
});
