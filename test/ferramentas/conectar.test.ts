import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Deps } from '../../src/ferramentas/base.js';
import { ErroWhatsapp, type EstadoWhatsapp } from '../../src/whatsapp/tipos.js';
import { armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { conexaoFalsa, deps } from '../ajuda/conexao-falsa.js';

function ambiente(estado: EstadoWhatsapp = 'nao_conectado', extra: Parameters<typeof conexaoFalsa>[0] = {}) {
  const conexao = conexaoFalsa({ estado, ...extra });
  const abertas: string[] = [];
  const d: Deps = {
    ...deps(armazemSemeado(), conexao),
    pareamento: {
      iniciarPaginaQr: async () => ({ url: 'http://127.0.0.1:1234/token', fechar: async () => {} }),
      abrirNavegador: (u) => void abertas.push(u),
    },
  };
  return { conexao, abertas, d };
}

describe('conectar_whatsapp', () => {
  it('código formatado com instruções', async () => {
    const { d, conexao } = ambiente();
    const r = await (await conectar(d)).chamar('conectar_whatsapp', { numero: '5584900000088' });
    expect(r.erro).toBe(false);
    expect(r.json.codigo).toBe('ABCD-EFGH');
    expect(r.json.instrucoes).toBe(
      'No celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho → "Conectar com número de telefone" e digite o código ABCD-EFGH. Depois me peça para ver o status.',
    );
    expect(conexao.chamadas.find((c) => c.metodo === 'parearPorCodigo')?.args).toEqual(['5584900000088']);
  });

  it('número sem DDI recusado', async () => {
    for (const numero of ['84900000088', '+5584900000088', '5584 90000-0088', 'abc']) {
      const { d, conexao } = ambiente();
      const r = await (await conectar(d)).chamar('conectar_whatsapp', { numero });
      expect(r.erro, numero).toBe(true);
      expect(r.texto).toBe('Informe o número com DDI e DDD, por exemplo 5584900000088.');
      expect(conexao.chamadas.map((c) => c.metodo)).not.toContain('parearPorCodigo');
    }
  });

  it('já conectado recusa', async () => {
    for (const estado of ['pronto', 'em_uso_por_outro_app'] as const) {
      const { d, conexao } = ambiente(estado);
      const r = await (await conectar(d)).chamar('conectar_whatsapp', { numero: '5584900000088' });
      expect(r.erro, estado).toBe(true);
      expect(r.texto).toBe('Seu WhatsApp já está conectado. Para usar outro número, peça primeiro para desconectar o WhatsApp.');
      expect(conexao.chamadas.map((c) => c.metodo)).not.toContain('parearPorCodigo');
    }
  });

  it('pareamento ou sincronização em andamento: explica em vez de dizer que já está conectado', async () => {
    const { d, conexao } = ambiente('sincronizando');
    const r = await (await conectar(d)).chamar('conectar_whatsapp', { numero: '5584900000088' });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe(
      'Já há uma conexão em andamento. Se você ainda não confirmou no celular, termine por lá com o código ou o QR que recebeu. Se já confirmou, o histórico está chegando: peça para ver o status do WhatsApp.',
    );
    expect(conexao.chamadas.map((c) => c.metodo)).not.toContain('parearPorCodigo');
  });

  it('sessão encerrada pode conectar de novo', async () => {
    const { d } = ambiente('sessao_encerrada');
    expect((await (await conectar(d)).chamar('conectar_whatsapp', { numero: '5584900000088' })).erro).toBe(false);
  });

  it('sem número devolve texto e imagem png', async () => {
    const { d, abertas } = ambiente('nao_conectado', { qrAtual: () => '2@abc,def,ghi' });
    const r = await (await conectar(d)).chamar('conectar_whatsapp');
    expect(r.erro).toBe(false);
    expect(r.conteudo[0].type).toBe('text');
    expect(r.conteudo[1].type).toBe('image');
    expect(r.conteudo[1].mimeType).toBe('image/png');
    expect(Buffer.from(r.conteudo[1].data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(r.json.pagina).toBe('http://127.0.0.1:1234/token');
    expect(abertas).toEqual(['http://127.0.0.1:1234/token']);
    const arquivo = path.join(d.pastaDados, 'qr.png');
    expect(r.json.arquivo_qr).toBe(arquivo);
    expect(existsSync(arquivo)).toBe(true);
    expect(readFileSync(arquivo).subarray(1, 4).toString()).toBe('PNG');
    if (process.platform !== 'win32') expect(statSync(arquivo).mode & 0o777).toBe(0o600);
  });
});

describe('conectar_whatsapp sem página', () => {
  it('se a página falhar, ainda devolve a imagem e o arquivo', async () => {
    const { d } = ambiente('nao_conectado', { qrAtual: () => '2@abc,def,ghi' });
    d.pareamento = {
      iniciarPaginaQr: async () => {
        throw new Error('porta indisponível');
      },
      abrirNavegador: () => {},
    };
    const r = await (await conectar(d)).chamar('conectar_whatsapp');
    expect(r.erro).toBe(false);
    expect(r.conteudo[1].type).toBe('image');
    expect(r.json.pagina).toBeNull();
    expect(existsSync(r.json.arquivo_qr)).toBe(true);
    expect(r.json.instrucoes).toContain('Escaneie a imagem');
  });

  it('se o navegador falhar ao abrir, mantém a página no resultado', async () => {
    const { d } = ambiente('nao_conectado', { qrAtual: () => '2@abc,def,ghi' });
    d.pareamento!.abrirNavegador = () => {
      throw new Error('sem navegador');
    };
    const r = await (await conectar(d)).chamar('conectar_whatsapp');
    expect(r.erro).toBe(false);
    expect(r.conteudo[1].type).toBe('image');
  });
});

describe('desconectar_whatsapp', () => {
  it('desconectar repassa apagar_dados', async () => {
    const { d, conexao } = ambiente('pronto');
    const { chamar } = await conectar(d);
    expect((await chamar('desconectar_whatsapp')).json).toEqual({ desconectado: true, dados_apagados: false });
    expect((await chamar('desconectar_whatsapp', { apagar_dados: true })).json).toEqual({ desconectado: true, dados_apagados: true });
    expect(conexao.chamadas.filter((c) => c.metodo === 'desconectar').map((c) => c.args)).toEqual([[false], [true]]);
  });

  it('se o celular não ficou sabendo, lembra de tirar o aparelho em Aparelhos conectados', async () => {
    const { d } = ambiente('pronto', { desconectar: async () => ({ saiuDoCelular: false }) });
    const r = await (await conectar(d)).chamar('desconectar_whatsapp');
    expect(r.json).toEqual({
      desconectado: true,
      dados_apagados: false,
      aviso:
        'Não consegui avisar o celular (sem internet?). Se este computador ainda aparecer no celular em Aparelhos conectados, toque nele e escolha Desconectar.',
    });
  });

  it('outro app usando o WhatsApp: erro que diz o que fazer, sem dizer que desconectou', async () => {
    const msg = 'Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora. Feche-o ou espere uns 3 minutos e peça de novo para desconectar.';
    const { d } = ambiente('pronto', { desconectar: async () => { throw new ErroWhatsapp('em_uso', msg); } });
    const r = await (await conectar(d)).chamar('desconectar_whatsapp', { apagar_dados: true });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe(msg);
  });
});
