import { describe, expect, it } from 'vitest';
import { AVISO_TERCEIROS } from '../../src/ferramentas/base.js';
import { FERRAMENTAS } from '../../src/ferramentas/index.js';
import { armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { deps } from '../ajuda/conexao-falsa.js';

const NOMES = [
  'status_whatsapp',
  'conectar_whatsapp',
  'desconectar_whatsapp',
  'listar_conversas',
  'ler_conversa',
  'buscar_contato',
  'buscar_mensagens',
  'pendencias',
  'transcrever_audio',
  'enviar_mensagem',
  'marcar_como_lida',
];
const LEITURA = ['status_whatsapp', 'listar_conversas', 'ler_conversa', 'buscar_contato', 'buscar_mensagens', 'pendencias'];
const COM_MENSAGENS = ['ler_conversa', 'buscar_mensagens', 'pendencias', 'transcrever_audio'];
const get = (nome: string) => FERRAMENTAS.find((f) => f.nome === nome)!;

describe('catálogo de ferramentas', () => {
  it('catálogo tem exatamente as 11 ferramentas', () => {
    expect(FERRAMENTAS.map((f) => f.nome).sort()).toEqual([...NOMES].sort());
  });
  it('ferramentas de leitura são readOnly', () => {
    for (const nome of LEITURA) expect(get(nome).anotacoes.readOnlyHint, nome).toBe(true);
  });
  it('ferramentas que devolvem mensagens avisam sobre conteúdo de terceiros', () => {
    for (const nome of COM_MENSAGENS) expect(get(nome).descricao, nome).toContain(AVISO_TERCEIROS);
  });
  it('desconectar é destrutiva e conectar não é só leitura', () => {
    expect(get('desconectar_whatsapp').anotacoes.destructiveHint).toBe(true);
    expect(get('conectar_whatsapp').anotacoes).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  });
  it('o servidor expõe as 11 ferramentas com anotações', async () => {
    const { cliente } = await conectar(deps(armazemSemeado()));
    const { tools } = await cliente.listTools();
    expect(tools.map((t: any) => t.name).sort()).toEqual([...NOMES].sort());
    const status = tools.find((t: any) => t.name === 'status_whatsapp') as any;
    expect(status.annotations.readOnlyHint).toBe(true);
  });
});

describe('servidor', () => {
  it('anuncia a versão do package.json', async () => {
    const { readFileSync } = await import('node:fs');
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    const { cliente } = await conectar(deps(armazemSemeado()));
    expect(cliente.getServerVersion()).toMatchObject({ name: 'mcp-whatsapp-local', version });
  });
});
