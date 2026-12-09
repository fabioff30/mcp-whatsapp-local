import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mensagemNodeAntigo, versaoSuportada } from '../src/versao-node.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'cli.js');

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
  it('exige 22.13 ou mais novo', () => {
    for (const v of ['22.13.0', '22.13.1', '22.20.0', '23.0.0', '24.11.1', '26.13.1', '100.0.0']) {
      expect(versaoSuportada(v), v).toBe(true);
    }
    for (const v of ['22.12.9', '22.0.0', '21.99.0', '20.18.1', '18.20.4', '', 'abc']) {
      expect(versaoSuportada(v), v).toBe(false);
    }
  });

  it('mensagem em português com o link de download', () => {
    const m = mensagemNodeAntigo('20.18.1');
    expect(m).toContain('20.18.1');
    expect(m).toContain('22.13');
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

  it('instalar respondido com "não" não mexe em nada', () => {
    const home = path.join(pasta, 'home');
    const r = spawnSync(process.execPath, [CLI, 'instalar'], {
      env: { ...ambiente(), HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), PATH: '' },
      input: 'n\n',
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Não encontrei');
    expect(existsSync(home)).toBe(false);
  });

  it('cli sem argumentos responde initialize e tools/list via stdio', async () => {
    const transporte = new StdioClientTransport({ command: process.execPath, args: [CLI], env: ambiente(), stderr: 'pipe' });
    let erros = '';
    transporte.stderr?.on('data', (d) => (erros += String(d)));
    const cliente = new Client({ name: 'teste', version: '1.0.0' });
    await cliente.connect(transporte);

    expect(cliente.getServerVersion()?.name).toBe('mcp-whatsapp-local');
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
