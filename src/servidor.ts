import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ErroEntrada } from './dominio/erros.js';
import { FERRAMENTAS } from './ferramentas/index.js';
import { RespostaComImagem, type Deps, type Ferramenta } from './ferramentas/base.js';
import { ErroWhatsapp } from './whatsapp/tipos.js';

const ERRO_INESPERADO = 'Erro inesperado. Tente de novo; se continuar, veja a seção "Problemas" do README.';

const texto = (t: string, isError = false) => ({
  content: [{ type: 'text' as const, text: t }],
  ...(isError ? { isError: true } : {}),
});

async function executar(f: Ferramenta<any>, args: unknown, deps: Deps) {
  try {
    const r = await f.executar(args, deps);
    if (r instanceof RespostaComImagem) {
      return {
        content: [
          { type: 'text' as const, text: JSON.stringify(r.dados) },
          { type: 'image' as const, data: Buffer.from(r.png).toString('base64'), mimeType: 'image/png' },
        ],
      };
    }
    return texto(JSON.stringify(r));
  } catch (e) {
    // Estes erros já trazem a mensagem pronta para a pessoa; o resto não vaza detalhe.
    if (e instanceof ErroEntrada || e instanceof ErroWhatsapp) return texto(e.message, true);
    return texto(ERRO_INESPERADO, true);
  }
}

/** Monta um McpServer com todas as ferramentas, ligadas às dependências dadas. */
export function criarServidor(deps: Deps, ferramentas: Ferramenta<any>[] = FERRAMENTAS): McpServer {
  const servidor = new McpServer({ name: 'mcp-whatsapp-local', title: 'WhatsApp (local)', version: '0.1.0' });
  for (const f of ferramentas) {
    servidor.registerTool(
      f.nome,
      { description: f.descricao, inputSchema: f.schema, annotations: f.anotacoes },
      (args: unknown) => executar(f, args, deps),
    );
  }
  return servidor;
}

/** Serve o MCP pelo stdin/stdout. O stdout é só do protocolo; logs vão para o stderr. */
export async function iniciarStdio(deps: Deps): Promise<void> {
  await criarServidor(deps).connect(new StdioServerTransport());
}
