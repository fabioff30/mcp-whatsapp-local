import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

  it('tira o BOM do começo (Bloco de Notas do Windows) e grava sem ele', () => {
    const r = mesclarJson('\uFEFF{"tema":"escuro"}', 'whatsapp', ENTRADA_PADRAO);
    expect(r.startsWith('{')).toBe(true);
    expect(JSON.parse(r)).toEqual({ tema: 'escuro', mcpServers: { whatsapp: ENTRADA_PADRAO } });
    expect(JSON.parse(mesclarJson('\uFEFF', 'whatsapp', ENTRADA_PADRAO))).toEqual({ mcpServers: { whatsapp: ENTRADA_PADRAO } });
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

  it('recusa o whatsapp definido como tabela em linha ou com chaves com ponto (evita chave duplicada)', () => {
    const formas = [
      '[mcp_servers]\nwhatsapp = { command = "npx", args = [] }\n',
      '[mcp_servers]\n"whatsapp" = { command = "npx" }\n',
      '[mcp_servers]\nwhatsapp.command = "npx"\n',
      'mcp_servers.whatsapp.command = "npx"\n',
      '[mcp_servers.outro]\ncommand = "a"\n[mcp_servers]\nwhatsapp.args = []\n',
    ];
    for (const f of formas) expect(() => mesclarToml(f, ENTRADA_PADRAO), f).toThrow(/não sei editar/);
    // Parecidos, mas não são o whatsapp: seguem normais.
    const ok = '[mcp_servers]\nwhatsapp_extra = { command = "a" }\n[mcp_servers.outro]\nwhatsapp = 1\n';
    expect(mesclarToml(ok, ENTRADA_PADRAO)).toBe(`${ok}\n${BLOCO}`);
  });

  it('mantém as quebras de linha CRLF do arquivo', () => {
    const antes = 'model = "x"\r\n\r\n[mcp_servers.whatsapp]\r\ncommand = "velho"\r\n\r\n[perfil]\r\nnome = "a"\r\n';
    expect(mesclarToml(antes, ENTRADA_PADRAO)).toBe(
      `model = "x"\r\n\r\n[perfil]\r\nnome = "a"\r\n\r\n${BLOCO.replaceAll('\n', '\r\n')}`,
    );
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
    antigravity: ['.gemini', 'antigravity'],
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
      { id: 'antigravity', nome: 'Antigravity', arquivo: path.join(home, '.gemini', 'antigravity', 'mcp_config.json') },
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

  it('um backup nunca apaga outro', () => {
    const arquivo = path.join(home, 'mcp.json');
    writeFileSync(arquivo, '{"a":1}');
    instalarEm('cursor', arquivo, ENTRADA_PADRAO);
    writeFileSync(arquivo, '{"a":2}');
    instalarEm('cursor', arquivo, ENTRADA_PADRAO);
    writeFileSync(arquivo, '{"a":3}');
    instalarEm('cursor', arquivo, ENTRADA_PADRAO);
    const copias = backups(home, 'mcp.json');
    expect(copias).toHaveLength(3);
    expect(copias.map((f) => JSON.parse(readFileSync(path.join(home, f), 'utf8')).a).sort()).toEqual([1, 2, 3]);
  });

  it('config que é um link simbólico: o link fica e o arquivo apontado é atualizado', () => {
    const real = path.join(home, 'real', 'mcp_config.json');
    mkdirSync(path.dirname(real));
    writeFileSync(real, ''); // o Antigravity cria o arquivo vazio
    const pasta = path.join(home, '.gemini', 'antigravity');
    mkdirSync(pasta, { recursive: true });
    const link = path.join(pasta, 'mcp_config.json');
    symlinkSync(real, link);

    const [cliente] = detectarClientes({ home, plataforma: 'darwin', env: {}, temComando: () => false });
    expect(cliente).toEqual({ id: 'antigravity', nome: 'Antigravity', arquivo: link });
    instalarEm('antigravity', link, ENTRADA_PADRAO);

    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(real);
    expect(JSON.parse(readFileSync(real, 'utf8'))).toEqual({ mcpServers: { whatsapp: ENTRADA_PADRAO } });
    // o backup é uma cópia comum do conteúdo de antes
    const [bak] = backups(pasta, 'mcp_config.json');
    expect(lstatSync(path.join(pasta, bak!)).isSymbolicLink()).toBe(false);
    expect(readFileSync(path.join(pasta, bak!), 'utf8')).toBe('');

    removerDe('antigravity', link);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(real, 'utf8'))).toEqual({ mcpServers: {} });
  });

  it('Codex com o whatsapp num formato que não sei editar: avisa e não mexe', () => {
    const arquivo = path.join(home, 'config.toml');
    const antes = '[mcp_servers]\nwhatsapp = { command = "npx" }\n';
    writeFileSync(arquivo, antes);
    expect(() => instalarEm('codex', arquivo, ENTRADA_PADRAO)).toThrow(/Codex: o arquivo .* não sei editar.*não mexi nele/);
    expect(() => removerDe('codex', arquivo)).toThrow(/não sei editar/);
    expect(readFileSync(arquivo, 'utf8')).toBe(antes);
    expect(backups(home, 'config.toml')).toEqual([]);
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
