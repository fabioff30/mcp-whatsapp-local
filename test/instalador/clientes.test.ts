import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  detectarClientes,
  ENTRADA_PADRAO,
  entradaDaPlataforma,
  instalarEm,
  mesclarJson,
  mesclarToml,
  removerDe,
} from '../../src/instalador/clientes.js';

const BLOCO = '[mcp_servers.whatsapp]\ncommand = "npx"\nargs = ["-y", "github:fabioff30/mcp-whatsapp-local"]\n';

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'instalador-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('entradas', () => {
  it('entrada padrão roda o pacote do GitHub com npx', () => {
    expect(ENTRADA_PADRAO).toEqual({ command: 'npx', args: ['-y', 'github:fabioff30/mcp-whatsapp-local'] });
  });

  it('no Windows passa pelo cmd /c; nos outros sistemas é a padrão', () => {
    expect(entradaDaPlataforma('darwin')).toEqual(ENTRADA_PADRAO);
    expect(entradaDaPlataforma('linux')).toEqual(ENTRADA_PADRAO);
    expect(entradaDaPlataforma('win32')).toEqual({
      command: 'cmd',
      args: ['/c', 'npx', '-y', 'github:fabioff30/mcp-whatsapp-local'],
    });
  });
});

describe('mesclarJson', () => {
  it('mesclarJson cria mcpServers em arquivo vazio', () => {
    for (const conteudo of [null, '', '  \n']) {
      expect(JSON.parse(mesclarJson(conteudo, 'whatsapp', ENTRADA_PADRAO))).toEqual({
        mcpServers: { whatsapp: { command: 'npx', args: ['-y', 'github:fabioff30/mcp-whatsapp-local'] } },
      });
    }
    expect(JSON.parse(mesclarJson('{"tema":"escuro"}', 'whatsapp', ENTRADA_PADRAO))).toEqual({
      tema: 'escuro',
      mcpServers: { whatsapp: { command: 'npx', args: ['-y', 'github:fabioff30/mcp-whatsapp-local'] } },
    });
  });

  it('mesclarJson preserva outros servidores e substitui whatsapp', () => {
    const antes = JSON.stringify({
      preferencias: { x: 1 },
      mcpServers: {
        outro: { command: 'node', args: ['a.js'], env: { A: '1' } },
        whatsapp: { command: 'velho', args: [], env: { B: '2' } },
      },
    });
    expect(JSON.parse(mesclarJson(antes, 'whatsapp', ENTRADA_PADRAO))).toEqual({
      preferencias: { x: 1 },
      mcpServers: {
        outro: { command: 'node', args: ['a.js'], env: { A: '1' } },
        whatsapp: { command: 'npx', args: ['-y', 'github:fabioff30/mcp-whatsapp-local'] },
      },
    });
  });

  it('JSON inválido ou que não é um objeto lança erro', () => {
    for (const ruim of ['{', '[]', '"texto"', '{"mcpServers": []}', '{"mcpServers": 3}']) {
      expect(() => mesclarJson(ruim, 'whatsapp', ENTRADA_PADRAO), ruim).toThrow();
    }
  });
});

describe('mesclarToml', () => {
  it('mesclarToml insere e substitui sem tocar em outras seções', () => {
    expect(mesclarToml(null, ENTRADA_PADRAO)).toBe(BLOCO);
    expect(mesclarToml('', ENTRADA_PADRAO)).toBe(BLOCO);

    const antes = [
      'model = "gpt-5"',
      '',
      '[mcp_servers.outro]',
      'command = "node"',
      'args = ["outro.js"]',
      '',
      '[mcp_servers.whatsapp]',
      'command = "velho"',
      'args = []',
      '',
      '[mcp_servers.whatsapp.env]',
      'MCP_WHATSAPP_PASTA = "/tmp/x"',
      '',
      '[mcp_servers.whatsapp_extra]',
      'command = "fica"',
      '',
      '[perfil]',
      'nome = "a"',
      '',
    ].join('\n');
    const depois = mesclarToml(antes, ENTRADA_PADRAO);
    expect(depois).toBe(
      [
        'model = "gpt-5"',
        '',
        '[mcp_servers.outro]',
        'command = "node"',
        'args = ["outro.js"]',
        '',
        '[mcp_servers.whatsapp_extra]',
        'command = "fica"',
        '',
        '[perfil]',
        'nome = "a"',
        '',
        BLOCO,
      ].join('\n'),
    );
    // Rodar de novo não duplica.
    expect(mesclarToml(depois, ENTRADA_PADRAO)).toBe(depois);
  });

  it('acha o cabeçalho com espaços ou aspas e não confunde linhas de valores', () => {
    const antes = [
      '[ mcp_servers."whatsapp" ]',
      'command = "velho"',
      'args = [',
      '  ["nao", "e", "cabecalho"],',
      ']',
      '[outra]',
      'x = 1',
    ].join('\n');
    expect(mesclarToml(antes, ENTRADA_PADRAO)).toBe(['[outra]', 'x = 1', '', BLOCO].join('\n'));
  });

  it('usa a entrada recebida (Windows)', () => {
    expect(mesclarToml(null, entradaDaPlataforma('win32'))).toBe(
      '[mcp_servers.whatsapp]\ncommand = "cmd"\nargs = ["/c", "npx", "-y", "github:fabioff30/mcp-whatsapp-local"]\n',
    );
  });
});

describe('detectarClientes', () => {
  const pastas = {
    desktopMac: ['Library', 'Application Support', 'Claude'],
    desktopLinux: ['.config', 'Claude'],
    cursor: ['.cursor'],
    codex: ['.codex'],
    antigravity: ['.gemini', 'config'],
  };
  const criar = (...partes: string[]) => mkdirSync(path.join(home, ...partes), { recursive: true });

  it('detectarClientes por plataforma', () => {
    const semClaude = { temComando: () => false, env: {} };

    expect(detectarClientes({ home, plataforma: 'darwin', ...semClaude })).toEqual([]);

    criar(...pastas.desktopMac);
    criar(...pastas.cursor);
    criar(...pastas.codex);
    criar(...pastas.antigravity);
    expect(detectarClientes({ home, plataforma: 'darwin', ...semClaude })).toEqual([
      { id: 'claude-desktop', nome: 'Claude Desktop', arquivo: path.join(home, ...pastas.desktopMac, 'claude_desktop_config.json') },
      { id: 'cursor', nome: 'Cursor', arquivo: path.join(home, '.cursor', 'mcp.json') },
      { id: 'codex', nome: 'Codex', arquivo: path.join(home, '.codex', 'config.toml') },
      { id: 'antigravity', nome: 'Antigravity', arquivo: path.join(home, '.gemini', 'config', 'mcp_config.json') },
    ]);

    // No Linux, a pasta do Claude Desktop é outra (ainda não existe).
    expect(detectarClientes({ home, plataforma: 'linux', ...semClaude }).map((c) => c.id)).toEqual([
      'cursor',
      'codex',
      'antigravity',
    ]);
    criar(...pastas.desktopLinux);
    expect(detectarClientes({ home, plataforma: 'linux', ...semClaude })[0]).toEqual({
      id: 'claude-desktop',
      nome: 'Claude Desktop',
      arquivo: path.join(home, ...pastas.desktopLinux, 'claude_desktop_config.json'),
    });

    // No Windows, o Claude Desktop fica em %APPDATA%\Claude.
    const appdata = path.join(home, 'AppData', 'Roaming');
    expect(detectarClientes({ home, plataforma: 'win32', ...semClaude, env: { APPDATA: appdata } })[0]?.id).toBe('cursor');
    criar('AppData', 'Roaming', 'Claude');
    expect(detectarClientes({ home, plataforma: 'win32', ...semClaude, env: { APPDATA: appdata } })[0]).toEqual({
      id: 'claude-desktop',
      nome: 'Claude Desktop',
      arquivo: path.join(appdata, 'Claude', 'claude_desktop_config.json'),
    });
  });

  it('Claude Code é detectado pelo comando claude, sem arquivo', () => {
    const pedidos: string[] = [];
    const r = detectarClientes({
      home,
      plataforma: 'darwin',
      env: {},
      temComando: (c) => (pedidos.push(c), c === 'claude'),
    });
    expect(r).toEqual([{ id: 'claude-code', nome: 'Claude Code', arquivo: null }]);
    expect(pedidos).toEqual(['claude']);
  });

  it('CODEX_HOME muda a pasta do Codex', () => {
    criar('outro-codex');
    const r = detectarClientes({ home, plataforma: 'darwin', env: { CODEX_HOME: path.join(home, 'outro-codex') }, temComando: () => false });
    expect(r).toEqual([{ id: 'codex', nome: 'Codex', arquivo: path.join(home, 'outro-codex', 'config.toml') }]);
  });
});

describe('instalarEm e removerDe', () => {
  const backups = (dir: string, nome: string) => readdirSync(dir).filter((f) => f.startsWith(`${nome}.bak-`));

  it('instalarEm faz backup e não sobrescreve JSON inválido', () => {
    const arquivo = path.join(home, 'mcp.json');

    // Arquivo inexistente: cria, sem backup.
    instalarEm('cursor', arquivo, ENTRADA_PADRAO);
    expect(JSON.parse(readFileSync(arquivo, 'utf8')).mcpServers.whatsapp).toEqual(ENTRADA_PADRAO);
    expect(backups(home, 'mcp.json')).toEqual([]);

    // Arquivo existente: backup com o conteúdo anterior, carimbo AAAAMMDDhhmmss.
    const anterior = JSON.stringify({ mcpServers: { outro: { command: 'x', args: [] } } });
    writeFileSync(arquivo, anterior);
    instalarEm('cursor', arquivo, ENTRADA_PADRAO);
    const [bak] = backups(home, 'mcp.json');
    expect(bak).toMatch(/^mcp\.json\.bak-\d{14}$/);
    expect(readFileSync(path.join(home, bak!), 'utf8')).toBe(anterior);
    expect(Object.keys(JSON.parse(readFileSync(arquivo, 'utf8')).mcpServers)).toEqual(['outro', 'whatsapp']);

    // JSON inválido: avisa (erro com orientação) e não mexe no arquivo nem cria backup.
    const invalido = path.join(home, 'invalido.json');
    writeFileSync(invalido, '{ "mcpServers": ');
    expect(() => instalarEm('claude-desktop', invalido, ENTRADA_PADRAO)).toThrow(/não é um JSON válido/);
    expect(readFileSync(invalido, 'utf8')).toBe('{ "mcpServers": ');
    expect(backups(home, 'invalido.json')).toEqual([]);
  });

  it('Codex grava o TOML com backup', () => {
    const arquivo = path.join(home, 'config.toml');
    writeFileSync(arquivo, 'model = "x"\n');
    instalarEm('codex', arquivo, ENTRADA_PADRAO);
    expect(readFileSync(arquivo, 'utf8')).toBe(`model = "x"\n\n${BLOCO}`);
    expect(backups(home, 'config.toml')).toHaveLength(1);
  });

  it('claude-code usa exec com os argumentos certos', () => {
    const chamadas: [string, string[]][] = [];
    instalarEm('claude-code', null, ENTRADA_PADRAO, (cmd, args) => void chamadas.push([cmd, args]));
    expect(chamadas).toEqual([
      ['claude', ['mcp', 'remove', '--scope', 'user', 'whatsapp']],
      ['claude', ['mcp', 'add', '--scope', 'user', 'whatsapp', '--', 'npx', '-y', 'github:fabioff30/mcp-whatsapp-local']],
    ]);

    // Se ainda não existia, o remove falha; o add acontece do mesmo jeito.
    const segunda: string[][] = [];
    instalarEm('claude-code', null, ENTRADA_PADRAO, (_cmd, args) => {
      segunda.push(args);
      if (args[1] === 'remove') throw new Error('não existe');
    });
    expect(segunda.map((a) => a[1])).toEqual(['remove', 'add']);

    // Falha no add sobe com orientação.
    expect(() =>
      instalarEm('claude-code', null, ENTRADA_PADRAO, (_c, args) => {
        if (args[1] === 'add') throw new Error('x');
      }),
    ).toThrow(/claude mcp add --scope user whatsapp -- npx -y github:fabioff30\/mcp-whatsapp-local/);

    const remocao: [string, string[]][] = [];
    removerDe('claude-code', null, (cmd, args) => void remocao.push([cmd, args]));
    expect(remocao).toEqual([['claude', ['mcp', 'remove', '--scope', 'user', 'whatsapp']]]);
  });

  it('removerDe tira só a entrada whatsapp, com backup', () => {
    const json = path.join(home, 'claude_desktop_config.json');
    writeFileSync(json, JSON.stringify({ x: 1, mcpServers: { outro: { command: 'a', args: [] }, whatsapp: ENTRADA_PADRAO } }));
    removerDe('claude-desktop', json);
    expect(JSON.parse(readFileSync(json, 'utf8'))).toEqual({ x: 1, mcpServers: { outro: { command: 'a', args: [] } } });
    expect(backups(home, 'claude_desktop_config.json')).toHaveLength(1);

    const toml = path.join(home, 'config.toml');
    writeFileSync(toml, `model = "x"\n\n${BLOCO}\n[mcp_servers.whatsapp.env]\nA = "1"\n`);
    removerDe('codex', toml);
    expect(readFileSync(toml, 'utf8')).toBe('model = "x"\n');

    // Sem a entrada (ou sem o arquivo): não mexe em nada.
    const semEntrada = path.join(home, 'mcp.json');
    writeFileSync(semEntrada, '{"mcpServers":{}}');
    removerDe('cursor', semEntrada);
    expect(readFileSync(semEntrada, 'utf8')).toBe('{"mcpServers":{}}');
    expect(backups(home, 'mcp.json')).toEqual([]);
    removerDe('cursor', path.join(home, 'nao-existe.json'));
    expect(existsSync(path.join(home, 'nao-existe.json'))).toBe(false);
  });
});
