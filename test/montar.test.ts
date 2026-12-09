import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Armazem } from '../src/armazem/armazem.js';
import { definir } from '../src/ferramentas/base.js';
import { FERRAMENTAS } from '../src/ferramentas/index.js';
import { VIDA_TRAVA_MS } from '../src/config.js';
import { montarDeps } from '../src/montar.js';
import { conectar } from './ajuda/cliente-mcp.js';
import { socketFalso } from './ajuda/socket-falso.js';

let pasta: string;
let fechar: (() => Promise<void>) | null;

beforeEach(() => {
  vi.stubEnv('MCP_WHATSAPP_LOG', 'silent');
  pasta = mkdtempSync(path.join(os.tmpdir(), 'montar-'));
  fechar = null;
});

afterEach(async () => {
  vi.useRealTimers();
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

  it('desconectar recusado porque outro app usa o WhatsApp (em_uso) não fecha nem troca o banco', async () => {
    const m = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    fechar = m.fechar;
    const armazemAntes = m.deps.armazem;
    armazemAntes.gravarEstado('marca', 'antes');
    // Outro processo vivo (o pai deste) segura a trava, como um app pareando ou com o socket aberto.
    writeFileSync(path.join(pasta, 'trava'), JSON.stringify({ pid: process.ppid, batida: Date.now() }));

    await expect(m.deps.conexao.desconectar(true)).rejects.toMatchObject({ codigo: 'em_uso' });

    expect(m.deps.armazem).toBe(armazemAntes); // mesmas partes
    expect(() => armazemAntes.gravarEstado('marca', 'depois')).not.toThrow(); // banco ainda aberto
    expect(armazemAntes.lerEstado('marca')).toBe('depois');
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
  });

  // No Windows não dá para apagar um arquivo aberto por outro processo, então o cenário abaixo não acontece lá.
  it.skipIf(process.platform === 'win32')(
    'chamada em curso quando outro app apaga os dados: termina no banco velho, e a próxima já usa o novo',
    async () => {
      let soltar!: () => void;
      const portao = new Promise<void>((r) => (soltar = r));
      let daChamada: Armazem | null = null;
      const lenta = definir({
        nome: 'lenta',
        descricao: 'segura a chamada até o teste soltar',
        schema: z.object({}),
        anotacoes: { readOnlyHint: true },
        async executar(_a, d) {
          const armazem = d.armazem;
          daChamada = armazem;
          await portao;
          // Depois da troca, a mesma chamada continua vendo as mesmas partes (banco e conexão).
          return {
            marca: armazem.lerEstado('marca'),
            mesmoArmazem: d.armazem === armazem,
            ultima: d.conexao.estado().ultimaSincronizacao,
          };
        },
      });
      const a = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
      const b = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
      fechar = async () => { await a.fechar(); await b.fechar(); };
      b.deps.armazem.gravarEstado('marca', 'antiga');
      b.deps.armazem.gravarEstado('ultima_sincronizacao', String(Date.UTC(2026, 11, 1)));
      const { chamar } = await conectar(b.deps, [lenta, ...FERRAMENTAS], () => {});

      const emCurso = chamar('lenta');
      await vi.waitFor(() => expect(daChamada).not.toBeNull());
      expect(await a.deps.conexao.desconectar(true)).toEqual({ saiuDoCelular: true }); // A apaga os dados

      // Chamada nova: banco novo na hora, sem esperar a que está em curso.
      const s = await chamar('status_whatsapp');
      expect(s).toMatchObject({ erro: false, json: { estado: 'nao_conectado' } });
      expect(b.deps.armazem).not.toBe(daChamada);
      expect(b.deps.armazem.lerEstado('marca')).toBeNull();

      // A chamada em curso termina no banco velho, que só então é fechado.
      soltar();
      expect(await emCurso).toMatchObject({
        erro: false,
        json: { marca: 'antiga', mesmoArmazem: true, ultima: Date.UTC(2026, 11, 1) / 1000 },
      });
      expect(() => daChamada!.lerEstado('marca')).toThrow(/not open/);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'outro app apagou a pasta inteira (desinstalar): só leitura responde "não conectado" sem recriar nada; conectar recria',
    async () => {
      // Só o timer de renovação da trava é falso: o resto (MCP em memória, espera da trava) segue real.
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const dados = path.join(pasta, 'dados');
      const sockets: ReturnType<typeof socketFalso>[] = [];
      const criarSocket = () => {
        const f = socketFalso();
        sockets.push(f);
        return f.sock;
      };
      const a = montarDeps({ MCP_WHATSAPP_PASTA: dados });
      const b = montarDeps({ MCP_WHATSAPP_PASTA: dados }, { criarSocket });
      fechar = async () => { await a.fechar(); await b.fechar(); };
      b.deps.armazem.gravarEstado('marca', 'antiga');
      const { chamar } = await conectar(b.deps, undefined, () => {});

      // O desinstalar do outro app: desconecta apagando os dados, fecha e tira a pasta.
      await a.deps.conexao.desconectar(true);
      await a.fechar();
      rmSync(dados, { recursive: true, force: true });

      const s = await chamar('status_whatsapp');
      expect(s.erro).toBe(false);
      expect(s.json).toMatchObject({
        estado: 'nao_conectado',
        explicacao: 'Seu WhatsApp ainda não está conectado. Peça: "conecta meu WhatsApp" e informe seu número com DDD.',
        historico_desde: null,
      });
      const l = await chamar('listar_conversas');
      expect(l.erro).toBe(true);
      expect(l.texto).toMatch(/não está conectado/);
      expect((await chamar('enviar_mensagem', { conversa: '5584900000002', texto: 'oi' })).texto).toMatch(/não está conectado/);
      expect(existsSync(dados)).toBe(false); // nada recriado

      // Conectar precisa da pasta: aí sim ela volta, com um banco novo.
      const c = chamar('conectar_whatsapp', { numero: '5584900000001' });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      sockets[0].emitir('connection.update', { qr: 'QR-1' });
      expect(await c).toMatchObject({ erro: false, json: { codigo: 'ABCD-EFGH' } });
      expect(existsSync(path.join(dados, 'dados.db'))).toBe(true);
      expect(b.deps.armazem.lerEstado('marca')).toBeNull();
      expect(b.deps.conexao.estado().estado).toBe('sincronizando');

      // As partes provisórias foram fechadas no fim da chamada, mas a trava é da conexão nova:
      // continua lá, e a renovação não acha que a perdeu.
      expect(existsSync(path.join(dados, 'trava'))).toBe(true);
      vi.advanceTimersByTime(VIDA_TRAVA_MS / 3);
      expect(existsSync(path.join(dados, 'trava'))).toBe(true);
      expect(sockets[0].enviados.map((x) => x.metodo)).not.toContain('end');
      expect(b.deps.conexao.estado().estado).toBe('sincronizando');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'o que segue rodando depois da chamada (como o vigia da página do QR) não fica preso às partes dela',
    async () => {
      const b = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
      const usar = b.deps.usar!;
      let vigia: ReturnType<typeof setInterval> | undefined;
      fechar = async () => { clearInterval(vigia); await b.fechar(); };
      // Timer criado dentro da chamada e que vive depois dela, como o da página do QR.
      await usar(async () => {
        vigia = setInterval(() => b.deps.conexao.estado(), 5);
      });
      const apagarPorOutroApp = async () => {
        const a = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
        await a.deps.conexao.desconectar(true);
        await a.fechar();
      };

      await apagarPorOutroApp();
      await usar(async () => b.deps.conexao.estado()); // troca e fecha as partes da 1ª chamada
      await new Promise((r) => setTimeout(r, 50)); // o vigia roda várias vezes
      const novo = await usar(async () => b.deps.armazem);

      await apagarPorOutroApp();
      await usar(async () => b.deps.conexao.estado());
      // Nenhuma chamada usa mais as partes trocadas: elas fecham (sem uso "fantasma" do vigia).
      expect(() => novo.lerEstado('x')).toThrow(/not open/);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'conectar por QR depois de a pasta sumir: a chamada passa a usar as partes novas até o fim',
    async () => {
      const dados = path.join(pasta, 'dados');
      const sockets: ReturnType<typeof socketFalso>[] = [];
      const criarSocket = () => {
        const f = socketFalso();
        sockets.push(f);
        return f.sock;
      };
      const b = montarDeps({ MCP_WHATSAPP_PASTA: dados }, { criarSocket });
      fechar = b.fechar;
      b.deps.pareamento = {
        iniciarPaginaQr: async () => ({ url: 'http://127.0.0.1:1234/token', fechar: async () => {} }),
        abrirNavegador: () => {},
      };
      const { chamar } = await conectar(b.deps, undefined, () => {});
      await b.fechar();
      rmSync(dados, { recursive: true, force: true });
      expect((await chamar('status_whatsapp')).json.estado).toBe('nao_conectado');

      // O QR é lido da conexão várias vezes durante a chamada: tem de ser a conexão nova, que pareia.
      const c = chamar('conectar_whatsapp');
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      sockets[0].emitir('connection.update', { qr: 'QR-1' });
      const r = await c;
      expect(r.erro).toBe(false);
      expect(r.json.pagina).toBe('http://127.0.0.1:1234/token');
      expect(existsSync(path.join(dados, 'qr.png'))).toBe(true);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'chamada antiga que termina depois de as partes novas pegarem a trava não apaga a trava delas',
    async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const sockets: ReturnType<typeof socketFalso>[] = [];
      const criarSocket = () => {
        const f = socketFalso();
        sockets.push(f);
        return f.sock;
      };
      let soltar!: () => void;
      const portao = new Promise<void>((r) => (soltar = r));
      let comecou = false;
      const lenta = definir({
        nome: 'lenta',
        descricao: 'segura a chamada até o teste soltar',
        schema: z.object({}),
        anotacoes: { readOnlyHint: true },
        async executar(_a, d) {
          comecou = true;
          d.conexao.estado(); // usa as partes velhas, como uma transcrição longa
          await portao;
          return {};
        },
      });
      const a = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
      const b = montarDeps({ MCP_WHATSAPP_PASTA: pasta }, { criarSocket });
      fechar = async () => { await a.fechar(); await b.fechar(); };
      const { chamar } = await conectar(b.deps, [lenta, ...FERRAMENTAS], () => {});

      const emCurso = chamar('lenta');
      await vi.waitFor(() => expect(comecou).toBe(true));
      await a.deps.conexao.desconectar(true); // outro app apaga os dados
      await a.fechar();

      const c = chamar('conectar_whatsapp', { numero: '5584900000001' }); // partes novas pegam a trava
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      sockets[0].emitir('connection.update', { qr: 'QR-1' });
      expect(await c).toMatchObject({ erro: false, json: { codigo: 'ABCD-EFGH' } });

      soltar();
      expect((await emCurso).erro).toBe(false); // as partes velhas fecham agora
      expect(existsSync(path.join(pasta, 'trava'))).toBe(true);
      vi.advanceTimersByTime(VIDA_TRAVA_MS / 3);
      expect(existsSync(path.join(pasta, 'trava'))).toBe(true);
      expect(sockets[0].enviados.map((x) => x.metodo)).not.toContain('end');
      expect(b.deps.conexao.estado().estado).toBe('sincronizando');
    },
  );

  it('fechar é idempotente e solta o banco', async () => {
    const m = montarDeps({ MCP_WHATSAPP_PASTA: pasta });
    await m.fechar();
    await m.fechar();
  });
});
