import { describe, expect, it } from 'vitest';
import { FERRAMENTAS } from '../../src/ferramentas/index.js';
import { AVISO_TERCEIROS } from '../../src/ferramentas/base.js';
import { MAX_DURACAO_S } from '../../src/ferramentas/audio.js';
import { PRAZO_TRANSCRICAO_MS } from '../../src/config.js';
import { ErroWhatsapp } from '../../src/whatsapp/tipos.js';
import { armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { conexaoFalsa, deps } from '../ajuda/conexao-falsa.js';
import { linha } from '../ajuda/linhas.js';
import { relogioFalso, transcritorFalso } from '../ajuda/transcritor-falso.js';

const JID = '5584900000001@s.whatsapp.net';
const audio = (id: string, segundos = 28) => linha({ jid: JID, id, pushName: 'Contato A', conteudo: { audioMessage: { seconds: segundos } } });
const OGG = new Uint8Array([1, 2, 3]);

describe('transcrever_audio', () => {
  it('é readOnly e avisa sobre terceiros', () => {
    const f = FERRAMENTAS.find((x) => x.nome === 'transcrever_audio')!;
    expect(f.anotacoes.readOnlyHint).toBe(true);
    expect(f.descricao).toContain(AVISO_TERCEIROS);
  });

  it('transcreve um áudio e grava a transcrição', async () => {
    const armazem = armazemSemeado({ mensagens: [audio('A1')] });
    const transcritor = transcritorFalso({ transcrever: 'Oi, tudo bem?' });
    const conexao = conexaoFalsa({ baixarMidia: async () => OGG });
    const { chamar } = await conectar(deps(armazem, conexao, transcritor));
    const r = (await chamar('transcrever_audio', { ids: ['A1'] })).json;
    expect(r.audios).toEqual([{ id: 'A1', autor: 'Contato A', data: '01/12/2026 16:45', duracao_s: 28, transcricao: 'Oi, tudo bem?' }]);
    expect(transcritor.chamadas.find((c) => c.metodo === 'transcrever')!.args[0]).toBe(OGG);
    expect(armazem.transcricao('A1')).toBe('Oi, tudo bem?');
  });

  it('segunda transcrição do mesmo id vem do cache sem baixar', async () => {
    const armazem = armazemSemeado({ mensagens: [audio('A1')] });
    const transcritor = transcritorFalso({ transcrever: 'uma vez só' });
    const conexao = conexaoFalsa({ baixarMidia: async () => OGG });
    const { chamar } = await conectar(deps(armazem, conexao, transcritor));
    await chamar('transcrever_audio', { ids: ['A1'] });
    const r = (await chamar('transcrever_audio', { ids: ['A1'] })).json;
    expect(r.audios[0]).toMatchObject({ id: 'A1', transcricao: 'uma vez só', cache: true });
    expect(conexao.chamadas.filter((c) => c.metodo === 'baixarMidia')).toHaveLength(1);
    expect(transcritor.chamadas.filter((c) => c.metodo === 'transcrever')).toHaveLength(1);
  });

  it('erros por id não derrubam os outros e a ordem é mantida', async () => {
    const armazem = armazemSemeado({
      mensagens: [
        audio('A1'),
        linha({ jid: JID, id: 'T1', conteudo: { conversation: 'oi' } }),
        audio('LONGO', MAX_DURACAO_S + 1),
        audio('VELHO'),
        audio('QUEDA'),
        audio('FALHA'),
      ],
    });
    const baixados: string[] = [];
    const conexao = conexaoFalsa({
      baixarMidia: async (m) => {
        baixados.push(m.id);
        if (m.id === 'VELHO') throw new ErroWhatsapp('midia_indisponivel', 'A mídia não está mais disponível no WhatsApp (mensagem antiga).');
        if (m.id === 'QUEDA') throw new ErroWhatsapp('falha', 'Não consegui baixar o áudio; tente de novo.');
        return OGG;
      },
    });
    let n = 0;
    const transcritor = transcritorFalso({ transcrever: async () => { n++; if (n === 2) throw new Error('modelo'); return 'ok'; } });
    const { chamar } = await conectar(deps(armazem, conexao, transcritor));
    const um = (await chamar('transcrever_audio', { ids: ['A1', 'T1', 'SUMIU', 'LONGO', 'VELHO'] })).json.audios;
    const dois = (await chamar('transcrever_audio', { ids: ['QUEDA', 'FALHA'] })).json.audios;
    expect([...um, ...dois].map((a: any) => [a.id, a.erro ?? a.transcricao])).toEqual([
      ['A1', 'ok'],
      ['T1', 'Essa mensagem não é um áudio.'],
      ['SUMIU', 'Mensagem não encontrada.'],
      ['LONGO', 'Áudio longo demais para transcrever (máx. 10 min).'],
      ['VELHO', 'A mídia não está mais disponível no WhatsApp (mensagem antiga).'],
      ['QUEDA', 'Não consegui baixar o áudio; tente de novo.'],
      ['FALHA', 'Falha ao transcrever o áudio.'],
    ]);
    expect(baixados).not.toContain('T1');
    expect(baixados).not.toContain('LONGO');
  });

  it('WhatsApp em uso por outro app vira erro da chamada', async () => {
    const conexao = conexaoFalsa({ baixarMidia: async () => { throw new ErroWhatsapp('em_uso', 'Outro app está usando o WhatsApp; tente em instantes.'); } });
    const { chamar } = await conectar(deps(armazemSemeado({ mensagens: [audio('A1')] }), conexao));
    const r = await chamar('transcrever_audio', { ids: ['A1'] });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe('Outro app está usando o WhatsApp; tente em instantes.');
  });

  it('modelo ausente responde preparando e dispara prepararModelo', async () => {
    const transcritor = transcritorFalso({ estadoModelo: { estado: 'ausente', progresso: null }, prepararModelo: async () => { throw new Error('rede'); } });
    const conexao = conexaoFalsa({ baixarMidia: async () => OGG });
    const { chamar } = await conectar(deps(armazemSemeado({ mensagens: [audio('A1')] }), conexao, transcritor));
    const r = await chamar('transcrever_audio', { ids: ['A1'] });
    expect(r.erro).toBe(false);
    expect(r.json).toEqual({
      preparando: true,
      progresso: 0,
      mensagem: 'Baixando o modelo de transcrição (0%). Isso só acontece uma vez; peça de novo em alguns minutos.',
    });
    expect(transcritor.chamadas.some((c) => c.metodo === 'prepararModelo')).toBe(true);
    expect(conexao.chamadas.some((c) => c.metodo === 'baixarMidia')).toBe(false);
  });

  it('modelo baixando informa o progresso arredondado', async () => {
    const transcritor = transcritorFalso({ estadoModelo: { estado: 'baixando', progresso: 42.6 } });
    const { chamar } = await conectar(deps(armazemSemeado({ mensagens: [audio('A1')] }), conexaoFalsa(), transcritor));
    const r = (await chamar('transcrever_audio', { ids: ['A1'] })).json;
    expect(r).toMatchObject({ preparando: true, progresso: 43 });
    expect(r.mensagem).toContain('(43%)');
  });

  it('mais de 5 ids é recusado pelo schema', async () => {
    const { chamar } = await conectar(deps(armazemSemeado()));
    expect((await chamar('transcrever_audio', { ids: [] })).erro).toBe(true);
    expect((await chamar('transcrever_audio', { ids: ['a', 'b', 'c', 'd', 'e', 'f'] })).erro).toBe(true);
  });

  it('lote que passa do prazo devolve os restantes com erro de tempo', async () => {
    const relogio = relogioFalso();
    const armazem = armazemSemeado({ mensagens: [audio('A1'), audio('A2'), audio('A3')] });
    const transcritor = transcritorFalso({ relogio, msPorTranscricao: 30_000 });
    const conexao = conexaoFalsa({ baixarMidia: async () => OGG });
    const { chamar } = await conectar({ ...deps(armazem, conexao, transcritor), agora: relogio.agora });
    const r = (await chamar('transcrever_audio', { ids: ['A1', 'A2', 'A3'] })).json;
    expect(r.audios.map((a: any) => [a.id, a.erro ?? a.transcricao])).toEqual([
      ['A1', 'transcrição'],
      ['A2', 'transcrição'],
      ['A3', 'Não deu tempo de transcrever este áudio agora; peça de novo só este id.'],
    ]);
    expect(conexao.chamadas.filter((c) => c.metodo === 'baixarMidia')).toHaveLength(2);
    // O que terminou ficou guardado: pedir de novo só o id que faltou.
    expect(armazem.transcricao('A2')).toBe('transcrição');
    expect(armazem.transcricao('A3')).toBeNull();
  });

  it('áudio único mais lento que o prazo volta com erro de tempo e fica guardado quando termina', async () => {
    const relogio = relogioFalso();
    const armazem = armazemSemeado({ mensagens: [audio('A1')] });
    let terminar!: (t: string) => void;
    const transcritor = transcritorFalso({ transcrever: () => new Promise<string>((r) => { terminar = r; }) });
    // O download consome quase todo o prazo: sobram 30 ms (de verdade) para a transcrição.
    const conexao = conexaoFalsa({ baixarMidia: async () => { relogio.avancar(PRAZO_TRANSCRICAO_MS - 30); return OGG; } });
    const { chamar } = await conectar({ ...deps(armazem, conexao, transcritor), agora: relogio.agora });

    const r = (await chamar('transcrever_audio', { ids: ['A1'] })).json;
    expect(r.audios).toEqual([{ id: 'A1', erro: 'Não deu tempo de transcrever este áudio agora; peça de novo só este id.' }]);

    // Pedido de novo enquanto ainda transcreve: espera a mesma transcrição, sem baixar nem transcrever de novo.
    const outra = chamar('transcrever_audio', { ids: ['A1'] });
    await new Promise((r) => setTimeout(r, 20));
    terminar('terminou depois');
    expect((await outra).json.audios[0]).toMatchObject({ id: 'A1', transcricao: 'terminou depois' });
    expect(armazem.transcricao('A1')).toBe('terminou depois');
    expect(conexao.chamadas.filter((c) => c.metodo === 'baixarMidia')).toHaveLength(1);
    expect(transcritor.chamadas.filter((c) => c.metodo === 'transcrever')).toHaveLength(1);

    expect((await chamar('transcrever_audio', { ids: ['A1'] })).json.audios[0]).toMatchObject({ cache: true, transcricao: 'terminou depois' });
  });

  it('transcrição que termina depois do prazo é guardada para o próximo pedido', async () => {
    const relogio = relogioFalso();
    const armazem = armazemSemeado({ mensagens: [audio('A1')] });
    let terminar!: (t: string) => void;
    const transcritor = transcritorFalso({ transcrever: () => new Promise<string>((r) => { terminar = r; }) });
    const conexao = conexaoFalsa({ baixarMidia: async () => { relogio.avancar(PRAZO_TRANSCRICAO_MS - 30); return OGG; } });
    const { chamar } = await conectar({ ...deps(armazem, conexao, transcritor), agora: relogio.agora });
    expect((await chamar('transcrever_audio', { ids: ['A1'] })).json.audios[0].erro).toMatch(/Não deu tempo/);
    terminar('guardada');
    await new Promise((r) => setTimeout(r, 0));
    expect(armazem.transcricao('A1')).toBe('guardada');
    expect((await chamar('transcrever_audio', { ids: ['A1'] })).json.audios[0]).toMatchObject({ cache: true, transcricao: 'guardada' });
  });
});
