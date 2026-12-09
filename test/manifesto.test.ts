import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FERRAMENTAS } from '../src/ferramentas/index.js';

const ler = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const manifesto = ler('../manifest.json');
const pacote = ler('../package.json');

describe('manifest.json (.mcpb)', () => {
  it('a versão bate com a do package.json', () => {
    expect(manifesto.version).toBe(pacote.version);
    expect(manifesto.license).toBe('MIT');
  });
  it('as ferramentas são exatamente as do catálogo', () => {
    expect(manifesto.tools.map((t: { name: string }) => t.name).sort()).toEqual(FERRAMENTAS.map((f) => f.nome).sort());
    expect(manifesto.tools).toHaveLength(11);
  });
  it('exige Node 22.16+ ou 24+ (FTS5 no node:sqlite)', () => {
    expect(manifesto.compatibility.runtimes.node).toBe('>=22.16.0 <23.0.0 || >=24.0.0');
    expect(manifesto.compatibility.runtimes.node.replace(/\.0/g, '')).toBe(pacote.engines.node);
  });
  it('inicia dist/cli.js e repassa a configuração pelas variáveis que o programa lê', () => {
    expect(manifesto.server).toMatchObject({ type: 'node', entry_point: 'dist/cli.js' });
    expect(manifesto.server.mcp_config.args).toEqual(['${__dirname}/dist/cli.js']);
    expect(manifesto.server.mcp_config.env).toEqual({
      MCP_WHATSAPP_MODELO: '${user_config.modelo}',
      MCP_WHATSAPP_PASTA: '${user_config.pasta}',
    });
  });
  it('modelo padrão é base e a pasta é opcional', () => {
    expect(manifesto.user_config.modelo.default).toBe('base');
    expect(manifesto.user_config.pasta).toMatchObject({ type: 'directory', required: false });
  });
});
