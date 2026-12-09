import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import pino from 'pino';
import { ErroEntrada } from './dominio/erros.js';
import { FERRAMENTAS } from './ferramentas/index.js';
import { RespostaComImagem, type Deps, type Ferramenta } from './ferramentas/base.js';
import { ErroWhatsapp } from './whatsapp/tipos.js';

/** Versão do package.json (fica um nível acima de src/ e de dist/, também no pacote .mcpb). */
const VERSAO: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const ERRO_INESPERADO = 'Erro inesperado. Tente de novo; se continuar, veja a seção "Problemas" do README.';

/** Recebe uma linha de log (já sem dados pessoais) de um erro que não era esperado. */
export type RegistrarErro = (texto: string) => void;

let logger: pino.Logger | undefined;
/** Padrão: pino no stderr, nível de MCP_WHATSAPP_LOG (padrão warn); o stdout é do protocolo. */
const registrarNoStderr: RegistrarErro = (t) => {
  if (!logger) {
    const nivel = process.env.MCP_WHATSAPP_LOG ?? '';
    const valido = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'].includes(nivel);
    logger = pino({ level: valido ? nivel : 'warn', base: undefined }, pino.destination({ fd: 2, sync: true }));
  }
  logger.error(t);
};

/** Nome (e código, se houver) do erro. A mensagem fica de fora: pode trazer número, JID ou texto. */
function descreverErro(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const codigo = (e as { code?: unknown }).code;
  return typeof codigo === 'string' || typeof codigo === 'number' ? `${e.name} (${codigo})` : e.name;
}

const texto = (t: string, isError = false) => ({
  content: [{ type: 'text' as const, text: t }],
  ...(isError ? { isError: true } : {}),
});

async function executar(f: Ferramenta<any>, args: unknown, deps: Deps, registrarErro: RegistrarErro) {
  try {
    const rodar = () => f.executar(args, deps);
    const r = await (deps.usar ? deps.usar(rodar) : rodar());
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
    try {
      registrarErro(`erro inesperado na ferramenta ${f.nome}: ${descreverErro(e)}`);
    } catch {
      // o log nunca derruba a resposta
    }
    return texto(ERRO_INESPERADO, true);
  }
}

/** Monta um McpServer com todas as ferramentas, ligadas às dependências dadas. */
export function criarServidor(
  deps: Deps,
  ferramentas: Ferramenta<any>[] = FERRAMENTAS,
  registrarErro: RegistrarErro = registrarNoStderr,
): McpServer {
  const servidor = new McpServer({ name: 'mcp-whatsapp-local', title: 'WhatsApp (local)', version: VERSAO });
  for (const f of ferramentas) {
    servidor.registerTool(
      f.nome,
      { description: f.descricao, inputSchema: f.schema, annotations: f.anotacoes },
      (args: unknown) => executar(f, args, deps, registrarErro),
    );
  }
  return servidor;
}

/** Serve o MCP pelo stdin/stdout. O stdout é só do protocolo; logs vão para o stderr. */
export async function iniciarStdio(deps: Deps): Promise<void> {
  await criarServidor(deps).connect(new StdioServerTransport());
}
