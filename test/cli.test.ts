import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mensagemNodeAntigo, versaoSuportada } from '../src/versao-node.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// CLI_DO_PACOTE=<pasta extraída do .mcpb> roda estes testes contra o pacote podado (teste de fumaça do empacotamento).
const CLI = path.join(process.env.CLI_DO_PACOTE ?? RAIZ, 'dist', 'cli.js');

let pasta: string;

/** Ambiente do processo filho: pasta temporária, sem log e sem herdar MCP_WHATSAPP_* da máquina. */
const ambiente = (): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('MCP_WHATSAPP_')) env[k] = v;
  return { ...env, MCP_WHATSAPP_PASTA: pasta, MCP_WHATSAPP_LOG: 'silent' };
};

const rodar = (args: string[], entrada = '') =>
  spawnSync(process.execPath, [CLI, ...args], { env: ambiente(), input: entrada, encoding: 'utf8', timeout: 30_000 });

beforeAll(() => {
  // O teste usa o dist/ de verdade (o mesmo que o npx roda); compila antes para não testar um build velho.
  execFileSync(process.execPath, [path.join(RAIZ, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], {
    cwd: RAIZ,
    stdio: 'pipe',
  });
}, 120_000);

beforeEach(() => {
  pasta = mkdtempSync(path.join(os.tmpdir(), 'cli-'));
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
});

describe('versão do Node', () => {
  it('exige 22.16 ou mais novo no Node 22, ou o 24 em diante (antes disso o node:sqlite não tem a busca FTS5)', () => {
    for (const v of ['22.16.0', '22.16.1', '22.20.0', '24.0.0', '24.11.1', '26.13.1', '100.0.0']) {
      expect(versaoSuportada(v), v).toBe(true);
    }
    for (const v of ['22.15.9', '22.13.0', '22.0.0', '23.0.0', '23.11.1', '21.99.0', '20.18.1', '18.20.4', '', 'abc']) {
      expect(versaoSuportada(v), v).toBe(false);
    }
  });

  it('mensagem em português com o link de download', () => {
    const m = mensagemNodeAntigo('20.18.1');
    expect(m).toContain('20.18.1');
    expect(m).toContain('22.16');
    expect(m).toContain('24');
    expect(m).toContain('https://nodejs.org/pt-br/download');
  });
});

describe('cli', () => {
  it('cli --ajuda lista os comandos', () => {
    const r = rodar(['--ajuda']);
    expect(r.status).toBe(0);
    for (const c of ['instalar', 'parear', 'parear --numero', 'status', 'sair', 'desinstalar', '--ajuda']) {
      expect(r.stdout).toContain(c);
    }
    expect(r.stderr).toBe('');
  });

  it('comando desconhecido sai com código 1 e mostra a ajuda no stderr', () => {
    const r = rodar(['xpto']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('Comando desconhecido: xpto');
    expect(r.stderr).toContain('instalar');
  });

  it('status imprime o estado no stdout, sem conectar', () => {
    const r = rodar(['status']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Seu WhatsApp ainda não está conectado');
    expect(existsSync(path.join(pasta, 'trava'))).toBe(false);
  });

  it('parear --numero recusa número sem DDI', () => {
    const r = rodar(['parear', '--numero', '84900000088']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Informe o número com DDI e DDD, por exemplo 5584900000088.');
    expect(existsSync(path.join(pasta, 'trava'))).toBe(false);
  });

  /** Roda um comando com HOME falso (e PATH vazio: sem `claude`) e a pasta de dados de teste. */
  const rodarComHome = (home: string, args: string[], entrada: string) =>
    spawnSync(process.execPath, [CLI, ...args], {
      env: { ...ambiente(), HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), PATH: '' },
      input: entrada,
      encoding: 'utf8',
      timeout: 30_000,
    });

  it('instalar sem aplicativos compatíveis só orienta', () => {
    const home = path.join(pasta, 'home');
    const r = rodarComHome(home, ['instalar'], 'n\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Não encontrei');
    expect(existsSync(home)).toBe(false);
  });

  it('instalar respondido com "não" não mexe em nada', () => {
    const home = path.join(pasta, 'home');
    const cursor = path.join(home, '.cursor');
    mkdirSync(cursor, { recursive: true });
    const antes = '{"mcpServers":{"outro":{"command":"x","args":[]}}}';
    writeFileSync(path.join(cursor, 'mcp.json'), antes);

    const r = rodarComHome(home, ['instalar'], 'n\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Cursor');
    expect(r.stdout).toContain('Configurar nestes aplicativos? (s/N)');
    expect(r.stdout).toContain('Tudo bem, não mudei nada.');
    expect(readFileSync(path.join(cursor, 'mcp.json'), 'utf8')).toBe(antes);
    expect(readdirSync(cursor)).toEqual(['mcp.json']); // sem backup
    expect(readdirSync(pasta).sort()).toEqual(['home']); // nem a pasta de dados foi aberta
  });

  it('desinstalar com outro app usando o WhatsApp não apaga nada e manda fechar os outros apps', () => {
    const home = path.join(pasta, 'home');
    mkdirSync(home);
    // Outro processo vivo (este, o do teste) com a trava recém-renovada.
    writeFileSync(path.join(pasta, 'trava'), JSON.stringify({ pid: process.pid, batida: Date.now() }));
    writeFileSync(path.join(pasta, 'qr.png'), 'x');

    const r = rodarComHome(home, ['desinstalar'], 's\n');
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain('Dados apagados.');
    expect(r.stderr).toContain('Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora, então não desconectei nem apaguei nada.');
    expect(r.stderr).toContain('rode este comando de novo');
    expect(readdirSync(pasta).sort()).toEqual(['dados.db', 'home', 'qr.png', 'trava']);
  });

  it('sair com outro app usando o WhatsApp não apaga nada', () => {
    writeFileSync(path.join(pasta, 'trava'), JSON.stringify({ pid: process.pid, batida: Date.now() }));
    const r = rodar(['sair'], 's\n');
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain('Pronto');
    expect(r.stderr).toContain('não desconectei nem apaguei nada');
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
  });

  it('desinstalar sem outro app apaga a pasta de dados inteira', () => {
    const dados = path.join(pasta, 'dados');
    mkdirSync(dados);
    writeFileSync(path.join(dados, 'qr.png'), 'x');
    const home = path.join(pasta, 'home');
    mkdirSync(home);
    const r = spawnSync(process.execPath, [CLI, 'desinstalar'], {
      env: { ...ambiente(), MCP_WHATSAPP_PASTA: dados, HOME: home, USERPROFILE: home, PATH: '' },
      input: 's\n',
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain('Feche os outros aplicativos.');
    expect(existsSync(dados)).toBe(false);
  });

  it('cli sem argumentos responde initialize e tools/list via stdio', async () => {
    const transporte = new StdioClientTransport({ command: process.execPath, args: [CLI], env: ambiente(), stderr: 'pipe' });
    let erros = '';
    transporte.stderr?.on('data', (d) => (erros += String(d)));
    const cliente = new Client({ name: 'teste', version: '1.0.0' });
    await cliente.connect(transporte);

    expect(cliente.getServerVersion()?.name).toBe('mcp-whatsapp-local');
    expect(cliente.getServerVersion()?.version).toBe(JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version);
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(11);

    const r: any = await cliente.callTool({ name: 'status_whatsapp', arguments: {} });
    expect(JSON.parse(r.content[0].text).estado).toBe('nao_conectado');

    // Fechar o stdin encerra o processo (sem precisar de SIGTERM, que viria depois de 2 s).
    const inicio = Date.now();
    await cliente.close();
    expect(Date.now() - inicio).toBeLessThan(1_900);

    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
    expect(existsSync(path.join(pasta, 'trava'))).toBe(false); // ninguém tentou conectar
    expect(erros).toBe('');
  }, 30_000);
});
