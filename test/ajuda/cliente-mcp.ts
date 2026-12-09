import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { Deps, Ferramenta } from '../../src/ferramentas/base.js';
import { criarServidor, type RegistrarErro } from '../../src/servidor.js';

/** Conecta um cliente MCP real ao servidor, em memória. */
export async function conectar(d: Deps, ferramentas?: Ferramenta<any>[], registrarErro?: RegistrarErro) {
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  const servidor = criarServidor(d, ferramentas, registrarErro);
  await servidor.connect(ladoServidor);
  const cliente = new Client({ name: 'teste', version: '1.0.0' });
  await cliente.connect(ladoCliente);
  return {
    cliente,
    /** Chama a ferramenta e devolve { erro, texto, json, conteudo }. */
    async chamar(nome: string, args: Record<string, unknown> = {}) {
      const r: any = await cliente.callTool({ name: nome, arguments: args });
      const texto = r.content?.[0]?.text ?? '';
      let json: any;
      try { json = JSON.parse(texto); } catch { json = undefined; }
      return { erro: !!r.isError, texto, json, conteudo: (r.content ?? []) as any[] };
    },
  };
}
