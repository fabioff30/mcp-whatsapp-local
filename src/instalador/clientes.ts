import { execFileSync } from 'node:child_process';
import { accessSync, constants, copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type IdCliente = 'claude-desktop' | 'claude-code' | 'cursor' | 'codex' | 'antigravity';
export type EntradaServidor = { command: string; args: string[] };
export type Executar = (cmd: string, args: string[]) => void;

const PACOTE = 'github:fabioff30/mcp-whatsapp-local';
/** Chave do servidor nas configurações dos clientes. */
const CHAVE = 'whatsapp';

export const ENTRADA_PADRAO: EntradaServidor = { command: 'npx', args: ['-y', PACOTE] };

/**
 * Entrada para o sistema em que o instalador roda. No Windows o `npx` é um `npx.cmd`, que os
 * clientes iniciam sem shell e por isso não acham ("spawn npx ENOENT"); passar pelo `cmd /c`
 * é a orientação dos próprios clientes (Claude Desktop, Claude Code, Cursor).
 */
export function entradaDaPlataforma(plataforma: NodeJS.Platform = process.platform): EntradaServidor {
  if (plataforma !== 'win32') return ENTRADA_PADRAO;
  return { command: 'cmd', args: ['/c', ENTRADA_PADRAO.command, ...ENTRADA_PADRAO.args] };
}

/** Configuração que o instalador recusou mexer; a mensagem diz o que a pessoa faz. */
export class ErroConfiguracao extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroConfiguracao';
  }
}

// ---------- detecção ----------

const NOMES: Record<IdCliente, string> = {
  'claude-desktop': 'Claude Desktop',
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

type OpcoesDeteccao = {
  home: string;
  plataforma: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  temComando(c: string): boolean;
};

function arquivoDoClaudeDesktop(o: OpcoesDeteccao): string {
  const nome = 'claude_desktop_config.json';
  if (o.plataforma === 'darwin') return path.join(o.home, 'Library', 'Application Support', 'Claude', nome);
  if (o.plataforma === 'win32') return path.join(o.env.APPDATA || path.join(o.home, 'AppData', 'Roaming'), 'Claude', nome);
  return path.join(o.home, '.config', 'Claude', nome);
}

/** Clientes instalados: com arquivo, quando a pasta do arquivo existe; o Claude Code, pelo comando `claude`. */
export function detectarClientes(o: OpcoesDeteccao): { id: IdCliente; nome: string; arquivo: string | null }[] {
  const candidatos: [IdCliente, string | null][] = [
    ['claude-desktop', arquivoDoClaudeDesktop(o)],
    ['claude-code', null],
    ['cursor', path.join(o.home, '.cursor', 'mcp.json')],
    ['codex', path.join(o.env.CODEX_HOME || path.join(o.home, '.codex'), 'config.toml')],
    ['antigravity', path.join(o.home, '.gemini', 'config', 'mcp_config.json')],
  ];
  const achados: { id: IdCliente; nome: string; arquivo: string | null }[] = [];
  for (const [id, arquivo] of candidatos) {
    const presente = arquivo === null ? o.temComando('claude') : existsSync(path.dirname(arquivo));
    if (presente) achados.push({ id, nome: NOMES[id], arquivo });
  }
  return achados;
}

/** Procura o comando nas pastas do PATH (no Windows, com as extensões do PATHEXT). */
export function temComando(
  c: string,
  env: NodeJS.ProcessEnv = process.env,
  plataforma: NodeJS.Platform = process.platform,
): boolean {
  const pastas = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const extensoes = plataforma === 'win32' ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const p of pastas) {
    for (const x of extensoes) {
      const caminho = path.join(p, c + x);
      try {
        if (!statSync(caminho).isFile()) continue;
        if (plataforma !== 'win32') accessSync(caminho, constants.X_OK);
        return true;
      } catch {
        // não está aqui
      }
    }
  }
  return false;
}

// ---------- JSON ----------

type Objeto = Record<string, unknown>;
const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lê a configuração JSON; vazio vale como `{}`. Lança se não der para mexer com segurança. */
function lerJson(conteudo: string | null): Objeto {
  if (conteudo === null || conteudo.trim() === '') return {};
  let dados: unknown;
  try {
    dados = JSON.parse(conteudo);
  } catch {
    throw new ErroConfiguracao('não é um JSON válido');
  }
  if (!ehObjeto(dados)) throw new ErroConfiguracao('não tem o formato esperado (um objeto JSON)');
  if (dados.mcpServers !== undefined && !ehObjeto(dados.mcpServers)) {
    throw new ErroConfiguracao('tem um "mcpServers" com formato inesperado');
  }
  return dados;
}

const jsonFormatado = (dados: Objeto) => `${JSON.stringify(dados, null, 2)}\n`;

/** Põe (ou troca) a entrada do servidor em `mcpServers`, preservando todo o resto. */
export function mesclarJson(conteudo: string | null, chave: 'whatsapp', e: EntradaServidor): string {
  const dados = lerJson(conteudo);
  const servidores = (dados.mcpServers as Objeto | undefined) ?? {};
  servidores[chave] = { command: e.command, args: [...e.args] };
  dados.mcpServers = servidores;
  return jsonFormatado(dados);
}

/** Tira a entrada do servidor; devolve null se não havia nada a tirar. */
function removerJson(conteudo: string | null, chave: string): string | null {
  const dados = lerJson(conteudo);
  const servidores = dados.mcpServers as Objeto | undefined;
  if (!servidores || !(chave in servidores)) return null;
  delete servidores[chave];
  return jsonFormatado(dados);
}

// ---------- TOML (Codex) ----------

const CABECALHO = /^\s*\[\[?\s*([A-Za-z0-9_\-."' ]+?)\s*\]\]?\s*(#.*)?$/;
const SECAO = `mcp_servers.${CHAVE}`;

/** Nome da seção de um cabeçalho TOML (sem espaços nem aspas), ou null se a linha não é cabeçalho. */
function secaoDoCabecalho(linha: string): string | null {
  const m = CABECALHO.exec(linha);
  if (!m) return null;
  return m[1]!
    .split('.')
    .map((p) => p.trim().replace(/^["']|["']$/g, ''))
    .join('.');
}

/** Tira `[mcp_servers.whatsapp]` e as subseções dele (`[mcp_servers.whatsapp.env]`...). */
function removerToml(conteudo: string): { resto: string; achou: boolean } {
  const manter: string[] = [];
  let removendo = false;
  let achou = false;
  for (const linha of conteudo.split(/\r?\n/)) {
    const secao = secaoDoCabecalho(linha);
    if (secao !== null) {
      removendo = secao === SECAO || secao.startsWith(`${SECAO}.`);
      achou ||= removendo;
    }
    if (!removendo) manter.push(linha);
  }
  return { resto: manter.join('\n').trimEnd(), achou };
}

const tomlString = (s: string) => JSON.stringify(s);

/** Substitui (ou insere no fim) a seção `[mcp_servers.whatsapp]`, sem tocar nas outras. */
export function mesclarToml(conteudo: string | null, e: EntradaServidor): string {
  const { resto } = removerToml(conteudo ?? '');
  const bloco = [
    `[${SECAO}]`,
    `command = ${tomlString(e.command)}`,
    `args = [${e.args.map(tomlString).join(', ')}]`,
    '',
  ].join('\n');
  return resto ? `${resto}\n\n${bloco}` : bloco;
}

// ---------- instalar e remover ----------

const carimbo = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** Grava o arquivo novo, copiando antes o atual (se houver) para `<arquivo>.bak-AAAAMMDDhhmmss`. */
function gravarComBackup(arquivo: string, novo: string): void {
  if (existsSync(arquivo)) copyFileSync(arquivo, `${arquivo}.bak-${carimbo()}`);
  writeFileSync(arquivo, novo);
}

const lerSeExistir = (arquivo: string): string | null => (existsSync(arquivo) ? readFileSync(arquivo, 'utf8') : null);

/** Roda o comando sem shell (no Windows, pelo `cmd /c`, porque o `claude` é um `.cmd`). */
const executarPadrao: Executar = (cmd, args) => {
  const [c, a] = process.platform === 'win32' ? ['cmd', ['/c', cmd, ...args]] : [cmd, args];
  execFileSync(c, a, { stdio: 'ignore', timeout: 60_000 });
};

const ARGS_REMOVER_CLAUDE = ['mcp', 'remove', '--scope', 'user', CHAVE];

function exigirArquivo(id: IdCliente, arquivo: string | null): string {
  if (!arquivo) throw new ErroConfiguracao(`${NOMES[id]}: não sei onde fica a configuração.`);
  return arquivo;
}

function comOrientacao<T>(id: IdCliente, arquivo: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErroConfiguracao) {
      throw new ErroConfiguracao(
        `${NOMES[id]}: o arquivo ${arquivo} ${e.message}; não mexi nele. Corrija o arquivo (ou apague, se estiver vazio) e rode de novo.`,
      );
    }
    throw e;
  }
}

/** Escreve a entrada do servidor na configuração do cliente (com backup). */
export function instalarEm(id: IdCliente, arquivo: string | null, e: EntradaServidor, exec: Executar = executarPadrao): void {
  if (id === 'claude-code') {
    // `claude mcp add` recusa um nome que já existe: tira antes (se não existia, a remoção falha e tudo bem).
    try {
      exec('claude', ARGS_REMOVER_CLAUDE);
    } catch {
      // não existia
    }
    const args = ['mcp', 'add', '--scope', 'user', CHAVE, '--', e.command, ...e.args];
    try {
      exec('claude', args);
    } catch {
      throw new ErroConfiguracao(`Claude Code: o comando falhou. Rode no terminal: claude ${args.join(' ')}`);
    }
    return;
  }
  const alvo = exigirArquivo(id, arquivo);
  comOrientacao(id, alvo, () => {
    const atual = lerSeExistir(alvo);
    const novo = id === 'codex' ? mesclarToml(atual, e) : mesclarJson(atual, CHAVE, e);
    gravarComBackup(alvo, novo);
  });
}

/** Tira a entrada do servidor da configuração do cliente (com backup); sem a entrada, não mexe em nada. */
export function removerDe(id: IdCliente, arquivo: string | null, exec: Executar = executarPadrao): void {
  if (id === 'claude-code') {
    try {
      exec('claude', ARGS_REMOVER_CLAUDE);
    } catch {
      // o motivo comum é não haver a entrada; nada a remover
    }
    return;
  }
  const alvo = exigirArquivo(id, arquivo);
  comOrientacao(id, alvo, () => {
    const atual = lerSeExistir(alvo);
    if (atual === null) return;
    if (id === 'codex') {
      const { resto, achou } = removerToml(atual);
      if (achou) gravarComBackup(alvo, resto ? `${resto}\n` : '');
      return;
    }
    const novo = removerJson(atual, CHAVE);
    if (novo !== null) gravarComBackup(alvo, novo);
  });
}
