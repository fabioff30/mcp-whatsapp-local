import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { montarDeps } from '../src/montar.js';
import { conectar } from './ajuda/cliente-mcp.js';

let pasta: string;
let fechar: (() => Promise<void>) | null;

beforeEach(() => {
  vi.stubEnv('MCP_WHATSAPP_LOG', 'silent');
  pasta = mkdtempSync(path.join(os.tmpdir(), 'montar-'));
  fechar = null;
});

afterEach(async () => {
  await fechar?.();
  vi.unstubAllEnvs();
  rmSync(pasta, { recursive: true, force: true });
});

describe('montarDeps', () => {
  it('abre o banco na pasta de MCP_WHATSAPP_PASTA, sem conectar ao WhatsApp', async () => {
    const m = montarDeps({ MCP_WHATSAPP_PASTA: path.join(pasta, 'dados') });
    fechar = m.fechar;
    expect(m.deps.pastaDados).toBe(path.join(pasta, 'dados'));
    expect(existsSync(path.join(pasta, 'dados', 'dados.db'))).toBe(true);
    expect(m.deps.conexao.estado().estado).toBe('nao_conectado');
    expect(m.deps.transcritor.modelo).toBe('base');
    // Nada pegou a trava: a conexão só abre quando uma ferramenta precisa.
    expect(existsSync(path.join(pasta, 'dados', 'trava'))).toBe(false);
  });

  it('depois de desconectar apagando os dados, as ferramentas seguem funcionando com um banco novo', async () => {
    const m = montarDeps({ MCP_WHATSAPP_PASTA: pasta, MCP_WHATSAPP_MODELO: 'small' });
    fechar = m.fechar;
    const transcritorAntes = m.deps.transcritor;
    const { chamar } = await conectar(m.deps);

    const r = await chamar('desconectar_whatsapp', { apagar_dados: true });
    expect(r).toMatchObject({ erro: false, json: { desconectado: true, dados_apagados: true } });
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(false);

    const s = await chamar('status_whatsapp');
    expect(s.erro).toBe(false);
    expect(s.json.estado).toBe('nao_conectado');
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
    expect(m.deps.transcritor).not.toBe(transcritorAntes);
    expect(m.deps.transcritor.modelo).toBe('small');

    expect((await chamar('listar_conversas')).erro).toBe(true); // não conectado, mas sem banco fechado
    expect((await chamar('listar_conversas')).texto).toMatch(/não está conectado/);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'se apagar os arquivos falha depois de fechar o banco, o próximo uso reabre em vez de ficar preso no banco fechado',
    async () => {
      const m = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
      fechar = m.fechar;
      const { chamar } = await conectar(m.deps, undefined, () => {});
      // Pasta sem escrita: a conexão fecha o banco e o rmSync do dados.db falha (como o EBUSY do Windows).
      chmodSync(pasta, 0o500);
      try {
        const r = await chamar('desconectar_whatsapp', { apagar_dados: true });
        expect(r.erro).toBe(true);
        expect(r.texto).toBe(
          'A sessão deste computador foi encerrada, mas não consegui apagar os dados guardados: outro aplicativo (Claude, Cursor...) está com eles abertos. Feche os outros aplicativos e peça de novo para desconectar apagando os dados.',
        );
      } finally {
        chmodSync(pasta, 0o700);
      }
      expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true); // não deu para apagar

      const s = await chamar('status_whatsapp');
      expect(s.erro).toBe(false);
      expect(s.json.estado).toBe('nao_conectado');
      expect((await chamar('listar_conversas')).texto).toMatch(/não está conectado/);
    },
  );

  // No Windows não dá para apagar um arquivo aberto por outro processo, então o cenário abaixo não acontece lá.
  it.skipIf(process.platform === 'win32')('outro app apagou os dados: este percebe e passa a usar um banco novo', async () => {
    const a = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    const b = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    fechar = async () => { await a.fechar(); await b.fechar(); };
    b.deps.armazem.gravarEstado('marca', 'antiga');
    const armazemAntes = b.deps.armazem;

    expect(await a.deps.conexao.desconectar(true)).toEqual({ saiuDoCelular: true });
    a.deps.armazem.gravarEstado('outro', 'x'); // A já recriou o banco

    expect(b.deps.conexao.estado().estado).toBe('nao_conectado');
    expect(b.deps.armazem === armazemAntes).toBe(false);
    expect(b.deps.armazem.lerEstado('marca')).toBeNull();
    expect(b.deps.armazem.lerEstado('outro')).toBe('x'); // mesmo arquivo que A
  });

  it.skipIf(process.platform !== 'win32')('no Windows, apagar os dados com outro app com o banco aberto dá o erro de "não consegui apagar"', async () => {
    const a = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    const b = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    fechar = async () => { await a.fechar(); await b.fechar(); };
    b.deps.armazem.gravarEstado('marca', 'antiga'); // B mantém o arquivo aberto

    await expect(a.deps.conexao.desconectar(true)).rejects.toThrow(/não consegui apagar os dados guardados/);
  });

  it('fechar é idempotente e solta o banco', async () => {
    const m = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    await m.fechar();
    await m.fechar();
  });
});
