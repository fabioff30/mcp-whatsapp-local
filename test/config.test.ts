import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { garantirPasta, modeloWhisper, pastaDeDados } from '../src/config.js';

describe('pastaDeDados', () => {
  it('macOS', () => {
    expect(pastaDeDados({}, 'darwin', '/Users/a')).toBe('/Users/a/Library/Application Support/mcp-whatsapp-local');
  });
  it('Windows', () => {
    expect(pastaDeDados({ APPDATA: 'C:\\U\\a\\AppData\\Roaming' }, 'win32', 'C:\\U\\a')).toBe('C:\\U\\a\\AppData\\Roaming\\mcp-whatsapp-local');
  });
  it('Windows sem APPDATA usa o perfil', () => {
    expect(pastaDeDados({}, 'win32', 'C:\\U\\a')).toBe('C:\\U\\a\\AppData\\Roaming\\mcp-whatsapp-local');
  });
  it('Linux', () => {
    expect(pastaDeDados({}, 'linux', '/home/a')).toBe('/home/a/.local/share/mcp-whatsapp-local');
    expect(pastaDeDados({ XDG_DATA_HOME: '/x' }, 'linux', '/home/a')).toBe('/x/mcp-whatsapp-local');
  });
  it('MCP_WHATSAPP_PASTA sobrescreve', () => {
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '/p' }, 'darwin', '/Users/a')).toBe('/p');
    // Vazia (por exemplo, um campo opcional não preenchido na config do cliente) vale como ausente.
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '' }, 'darwin', '/Users/a')).toBe(
      '/Users/a/Library/Application Support/mcp-whatsapp-local',
    );
  });
  it('MCP_WHATSAPP_PASTA com ~ ou relativa vira caminho absoluto', () => {
    const home = process.platform === 'win32' ? 'C:\\U\\a' : '/Users/a';
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '~' }, process.platform, home)).toBe(home);
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '~/dados/wa' }, process.platform, home)).toBe(join(home, 'dados', 'wa'));
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: 'wa' }, process.platform, home)).toBe(resolve('wa'));
    // "~nome" não é a pasta pessoal: fica como caminho relativo comum
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '~x' }, process.platform, home)).toBe(resolve('~x'));
  });
  it('valor vazio ou "${user_config.pasta}" não substituído vale como ausente', () => {
    const padrao = '/Users/a/Library/Application Support/mcp-whatsapp-local';
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '${user_config.pasta}' }, 'darwin', '/Users/a')).toBe(padrao);
    expect(pastaDeDados({ MCP_WHATSAPP_PASTA: '   ' }, 'darwin', '/Users/a')).toBe(padrao);
  });
});

describe('modeloWhisper', () => {
  it('padrão base; aceita small; ignora valor desconhecido', () => {
    expect(modeloWhisper({})).toBe('base');
    expect(modeloWhisper({ MCP_WHATSAPP_MODELO: 'small' })).toBe('small');
    expect(modeloWhisper({ MCP_WHATSAPP_MODELO: 'xpto' })).toBe('base');
    expect(modeloWhisper({ MCP_WHATSAPP_MODELO: '' })).toBe('base');
    expect(modeloWhisper({ MCP_WHATSAPP_MODELO: '${user_config.modelo}' })).toBe('base');
  });
});

describe('garantirPasta', () => {
  it.skipIf(process.platform === 'win32')('não muda as permissões de uma pasta que já existia (escolhida pela pessoa)', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'mwl-'));
    try {
      chmodSync(raiz, 0o755);
      garantirPasta(raiz);
      expect(statSync(raiz).mode & 0o777).toBe(0o755);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it('cria a pasta (e as pais) com permissão 0700', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'mwl-'));
    try {
      const p = join(raiz, 'a', 'b');
      garantirPasta(p);
      expect(statSync(p).isDirectory()).toBe(true);
      if (process.platform !== 'win32') expect(statSync(p).mode & 0o777).toBe(0o700);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });
});
