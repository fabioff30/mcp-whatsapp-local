import { existsSync, rmdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { modeloWhisper, pastaDeDados, TETO_SYNC_INICIAL_MS } from '../config.js';
import { ErroEntrada } from '../dominio/erros.js';
import { statusWhatsapp } from '../ferramentas/status.js';
import { montarDeps } from '../montar.js';
import { abrirNavegador } from '../pareamento/navegador.js';
import { iniciarPaginaQr } from '../pareamento/pagina.js';
import { iniciarStdio } from '../servidor.js';
import { ErroWhatsapp, LEMBRETE_CELULAR, type Conexao } from '../whatsapp/tipos.js';
import { Trava } from '../whatsapp/trava.js';
import { detectarClientes, entradaDaPlataforma, ErroConfiguracao, instalarEm, removerDe, temComando } from './clientes.js';

const COMANDO = 'npx -y github:fabioff30/mcp-whatsapp-local';
const ERRO_INESPERADO = 'Tente de novo; se continuar, veja a seção "Problemas" do README.';

const out = (t = '') => void process.stdout.write(`${t}\n`);
const err = (t: string) => void process.stderr.write(`${t}\n`);

function ajuda(): string {
  return `mcp-whatsapp-local: o seu WhatsApp no Claude e em outros assistentes, rodando no seu computador.

Como usar:
  ${COMANDO} <comando>

Comandos:
  instalar                 configura o WhatsApp no Claude Desktop, Claude Code, Cursor, Codex e Antigravity
  parear                   conecta o seu WhatsApp (abre uma página com o QR)
  parear --numero 55...    conecta com um código para digitar no celular, em vez do QR
                           (número com DDI e DDD, só dígitos, por exemplo 5584900000088)
  status                   mostra se o WhatsApp está conectado e como está a sincronização
  sair                     desconecta este computador do seu WhatsApp
  desinstalar              tira a configuração dos aplicativos e, se você quiser, apaga os dados
  --ajuda                  mostra esta ajuda

Sem comando, roda o servidor MCP (é assim que os aplicativos o iniciam).

Variáveis de ambiente:
  MCP_WHATSAPP_PASTA       pasta dos dados (padrão: ${pastaDeDados({})})
  MCP_WHATSAPP_MODELO      modelo de transcrição de áudio: base (padrão) ou small
  MCP_WHATSAPP_LOG         nível do log no stderr (padrão: warn)
`;
}

/** Nome (e código) do erro, sem a mensagem. */
function descreverErro(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const codigo = (e as { code?: unknown }).code;
  return typeof codigo === 'string' || typeof codigo === 'number' ? `${e.name}, ${codigo}` : e.name;
}

// ---------- perguntas e progresso ----------

type Perguntador = { perguntar(texto: string): Promise<string | null>; fechar(): void };

/**
 * Lê respostas linha a linha. Guarda as linhas que chegam antes da pergunta (entrada redirecionada)
 * e devolve null quando a entrada acaba.
 */
function criarPerguntador(entrada: NodeJS.ReadableStream, saida: NodeJS.WritableStream): Perguntador {
  const rl = readline.createInterface({ input: entrada, terminal: false });
  const linhas: string[] = [];
  const esperando: ((l: string | null) => void)[] = [];
  let acabou = false;
  rl.on('line', (l) => {
    const quem = esperando.shift();
    if (quem) quem(l);
    else linhas.push(l);
  });
  rl.on('close', () => {
    acabou = true;
    for (const quem of esperando.splice(0)) quem(null);
  });
  return {
    perguntar(texto) {
      saida.write(`${texto} `);
      if (linhas.length) return Promise.resolve(linhas.shift()!);
      if (acabou) return Promise.resolve(null);
      return new Promise((r) => esperando.push(r));
    },
    fechar: () => rl.close(),
  };
}

/** Linha de progresso: no terminal, reescreve a mesma linha; redirecionado, uma linha por mudança. */
function criarProgresso() {
  let aberta = false;
  return {
    mostrar(t: string) {
      if (process.stdout.isTTY) {
        process.stdout.write(`\r${t}    `);
        aberta = true;
      } else out(t);
    },
    fim() {
      if (aberta) process.stdout.write('\n');
      aberta = false;
    },
  };
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** O que um comando usa: dependências e perguntas, criadas só quando precisa, e a limpeza no fim. */
class Sessao {
  private montado: ReturnType<typeof montarDeps> | null = null;
  private perguntador: Perguntador | null = null;

  deps() {
    return (this.montado ??= montarDeps()).deps;
  }

  perguntar(texto: string): Promise<string | null> {
    this.perguntador ??= criarPerguntador(process.stdin, process.stdout);
    return this.perguntador.perguntar(texto);
  }

  async confirmar(texto: string): Promise<boolean> {
    const r = (await this.perguntar(`${texto} (s/N)`))?.trim().toLowerCase() ?? '';
    return ['s', 'sim', 'y', 'yes'].includes(r);
  }

  async encerrar(): Promise<void> {
    this.perguntador?.fechar();
    this.perguntador = null;
    const m = this.montado;
    this.montado = null;
    await m?.fechar();
  }
}

// ---------- servidor ----------

const DICA_TERMINAL = `Este é o servidor do WhatsApp para assistentes (MCP). Quem o inicia é o próprio aplicativo (Claude, Cursor...); ele não precisa ficar aberto aqui.
Para configurar os aplicativos, rode: ${COMANDO} instalar
Para ver os comandos: ${COMANDO} --ajuda
`;

/** Modo servidor: stdout só do protocolo; qualquer texto vai para o stderr. */
async function servir(): Promise<number | null> {
  let montado: ReturnType<typeof montarDeps>;
  try {
    montado = montarDeps();
  } catch (e) {
    err(
      `Não consegui abrir a pasta de dados (${pastaDeDados()}): ${descreverErro(e)}. ` +
        'Confira se há espaço em disco e permissão para gravar nela, ou escolha outra pasta com MCP_WHATSAPP_PASTA.',
    );
    return 1;
  }
  if (process.stdin.isTTY) process.stderr.write(DICA_TERMINAL);
  // Alguma biblioteca que use console.log quebraria o protocolo: no modo servidor, tudo vai para o stderr.
  for (const nivel of ['log', 'info', 'debug'] as const) console[nivel] = (...a: unknown[]) => console.error(...a);
  await iniciarStdio(montado.deps);

  let saindo = false;
  const sair = () => {
    if (saindo) return;
    saindo = true;
    montado
      .fechar()
      .catch(() => {})
      .finally(() => process.exit(0));
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
  process.stdin.on('end', sair);
  process.stdin.on('close', sair);
  return null;
}

// ---------- parear ----------

const NUMERO_VALIDO = /^\d{12,}$/;
const MSG_NUMERO = 'Informe o número com DDI e DDD, por exemplo 5584900000088.';

/**
 * Conectado = o celular aceitou. Pelo QR, o QR some quando o pareamento termina; pelo código não
 * há QR, então vale o primeiro sinal da sincronização do histórico.
 */
function conectou(conexao: Conexao, modo: 'qr' | 'codigo'): boolean {
  const e = conexao.estado();
  if (e.estado === 'pronto') return true;
  if (e.estado !== 'sincronizando') return false;
  return modo === 'qr' ? conexao.qrAtual() === null : (e.progresso ?? 0) > 0;
}

/** Espera conectar e mostra a sincronização, até terminar ou até o teto da sincronização inicial. Exportada para os testes. */
export async function acompanhar(conexao: Conexao, modo: 'qr' | 'codigo'): Promise<number> {
  const limite = Date.now() + TETO_SYNC_INICIAL_MS + 30_000;
  const progresso = criarProgresso();
  let jaConectou = false;
  let ultimo: number | null = null;
  try {
    while (Date.now() < limite) {
      await esperar(1_000);
      const e = conexao.estado();
      if (e.estado === 'nao_conectado' || e.estado === 'sessao_encerrada') {
        progresso.fim();
        err(
          jaConectou
            ? 'A conexão caiu durante a sincronização. Rode o comando de novo.'
            : modo === 'codigo'
              ? 'O código expirou ou o pareamento foi cancelado no celular. Rode o comando de novo para receber outro código.'
              : 'O QR expirou ou o pareamento foi cancelado no celular. Rode o comando de novo.',
        );
        return 1;
      }
      if (!jaConectou && conectou(conexao, modo)) {
        jaConectou = true;
        out('Conectado! Agora estou trazendo o histórico de conversas; pode levar alguns minutos.');
      }
      if (e.estado === 'pronto') {
        progresso.fim();
        out(
          e.progresso != null && e.progresso < 100
            ? 'Pronto para usar. O resto do histórico chega aos poucos, nas próximas vezes que o assistente usar o WhatsApp.'
            : 'Sincronização concluída. Tudo pronto!',
        );
        return 0;
      }
      if (jaConectou && e.progresso != null && e.progresso !== ultimo) {
        ultimo = e.progresso;
        progresso.mostrar(`Sincronizando o histórico: ${e.progresso}%`);
      }
    }
  } finally {
    progresso.fim();
  }
  err(jaConectou ? 'A sincronização não terminou no tempo esperado; o resto chega aos poucos.' : 'O pareamento não terminou a tempo. Rode o comando de novo.');
  return jaConectou ? 0 : 1;
}

async function parear(s: Sessao, numero?: string): Promise<number> {
  if (numero !== undefined && !NUMERO_VALIDO.test(numero)) {
    err(MSG_NUMERO);
    return 1;
  }
  const { conexao } = s.deps();
  const { estado } = conexao.estado();
  if (estado !== 'nao_conectado' && estado !== 'sessao_encerrada') {
    out(`Seu WhatsApp já está conectado neste computador. Para trocar de número, rode antes: ${COMANDO} sair`);
    return 0;
  }

  let pagina: { fechar(): Promise<void> } | null = null;
  try {
    if (numero !== undefined) {
      out('Pedindo o código ao WhatsApp...');
      const codigo = await conexao.parearPorCodigo(numero);
      out();
      out(`  Seu código: ${codigo}`);
      out();
      out(
        'No celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho → ' +
          '"Conectar com número de telefone" e digite o código acima.',
      );
      out('Você tem cerca de 2 a 3 minutos para digitar o código. Se passar disso, rode o comando de novo.');
    } else {
      out('Preparando o QR...');
      await conexao.iniciarPareamentoQr();
      try {
        const p = await iniciarPaginaQr({ qrAtual: () => conexao.qrAtual(), conectado: () => conectou(conexao, 'qr') });
        pagina = p;
        abrirNavegador(p.url);
        out('Abri uma página no navegador com o QR. Se ela não abriu, copie este endereço no navegador:');
        out(`  ${p.url}`);
        out('No celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho e aponte a câmera para o QR.');
      } catch {
        await conexao.fechar();
        err(`Não consegui abrir a página do QR. Conecte com um código: ${COMANDO} parear --numero 55DDDNUMERO`);
        return 1;
      }
    }
    out();
    out('Aguardando a conexão (para cancelar, aperte Ctrl+C)...');
    return await acompanhar(conexao, numero === undefined ? 'qr' : 'codigo');
  } catch (e) {
    if (e instanceof ErroWhatsapp || e instanceof ErroEntrada) {
      err(e.message);
      return 1;
    }
    throw e;
  } finally {
    await pagina?.fechar();
  }
}

function argumentosDoParear(args: string[]): { numero?: string } | null {
  if (args.length === 0) return {};
  const [a, b] = args;
  if (args.length === 1 && a?.startsWith('--numero=')) return { numero: a.slice('--numero='.length).trim() };
  if (args.length === 2 && a === '--numero' && b !== undefined) return { numero: b.trim() };
  return null;
}

// ---------- modelo de transcrição ----------

async function baixarModelo(s: Sessao): Promise<number> {
  const t = s.deps().transcritor;
  if (t.estadoModelo().estado === 'pronto') {
    out('O modelo de transcrição já está baixado.');
    return 0;
  }
  out(`Baixando o modelo de transcrição (whisper-${t.modelo})...`);
  const progresso = criarProgresso();
  const vigia = setInterval(() => {
    const e = t.estadoModelo();
    if (e.progresso != null) progresso.mostrar(`Baixando o modelo: ${e.progresso}%`);
  }, 500);
  try {
    await t.prepararModelo();
    progresso.fim();
    out('Modelo de transcrição pronto.');
    return 0;
  } catch {
    progresso.fim();
    err('Não consegui baixar o modelo agora (confira a internet). Sem problema: ele é baixado na primeira vez que você pedir uma transcrição.');
    return 1;
  } finally {
    clearInterval(vigia);
  }
}

// ---------- comandos ----------

const detectar = () =>
  detectarClientes({ home: os.homedir(), plataforma: process.platform, env: process.env, temComando: (c) => temComando(c) });

async function instalar(s: Sessao): Promise<number> {
  const clientes = detectar();
  const entrada = entradaDaPlataforma();
  if (clientes.length === 0) {
    out('Não encontrei nenhum aplicativo compatível neste computador (Claude Desktop, Claude Code, Cursor, Codex ou Antigravity).');
    out('Instale um deles e rode este comando de novo, ou configure à mão um servidor MCP chamado "whatsapp" com:');
    out(`  ${JSON.stringify(entrada)}`);
    return 0;
  }

  out('Encontrei estes aplicativos:');
  for (const c of clientes) out(`  - ${c.nome}${c.arquivo ? ` (${c.arquivo})` : ''}`);
  if (!(await s.confirmar('Configurar nestes aplicativos?'))) {
    out('Tudo bem, não mudei nada.');
    return 0;
  }

  let configurados = 0;
  for (const c of clientes) {
    try {
      instalarEm(c.id, c.arquivo, entrada);
      out(`  - ${c.nome}: configurado`);
      configurados++;
    } catch (e) {
      err(`  - ${e instanceof ErroConfiguracao ? e.message : `${c.nome}: erro inesperado (${descreverErro(e)}). ${ERRO_INESPERADO}`}`);
    }
  }
  if (configurados === 0) return 1;
  out('Antes de mexer, guardei uma cópia de cada arquivo alterado (o nome da cópia termina em .bak- e a data).');
  out();

  if (await s.confirmar('Quer conectar o seu WhatsApp agora?')) {
    const r = await s.perguntar(
      'Para conectar com um código, digite seu número com DDI e DDD (por exemplo 5584900000088). Para usar o QR, só aperte Enter:',
    );
    const numero = r?.trim() ?? '';
    await parear(s, numero === '' ? undefined : numero);
    out();
  }

  const tamanho = modeloWhisper() === 'small' ? '250 MB' : '80 MB';
  if (await s.confirmar(`Baixar agora o modelo de transcrição de áudio (cerca de ${tamanho})? Senão, ele é baixado na primeira transcrição.`)) {
    await baixarModelo(s);
    out();
  }

  out('Pronto! Feche e abra de novo os aplicativos para o WhatsApp aparecer neles.');
  out('Depois é só pedir, por exemplo: "o que ficou pendente no meu WhatsApp esta semana?"');
  return 0;
}

async function status(s: Sessao): Promise<number> {
  const deps = s.deps();
  const r = (await statusWhatsapp.executar({}, deps)) as {
    estado: string;
    explicacao: string;
    progresso_sincronizacao: number | null;
    ultima_sincronizacao: string | null;
    historico_desde: string | null;
  };
  out(r.explicacao);
  if (r.estado === 'nao_conectado' || r.estado === 'sessao_encerrada') out(`Para conectar por aqui, rode: ${COMANDO} parear`);
  if (r.estado === 'sincronizando' && r.progresso_sincronizacao != null) out(`Sincronização do histórico: ${r.progresso_sincronizacao}%`);
  if (r.ultima_sincronizacao) out(`Última sincronização: ${r.ultima_sincronizacao}`);
  if (r.historico_desde) out(`Histórico guardado desde: ${r.historico_desde}`);
  out(`Pasta de dados: ${deps.pastaDados}`);
  return 0;
}

const AVISO_CELULAR = `Não consegui avisar o celular (sem internet?). ${LEMBRETE_CELULAR}`;

/** Desconecta; se outro app está usando o WhatsApp, explica e devolve null (nada foi apagado). */
async function desconectarOuExplicar(conexao: Conexao, apagar: boolean): Promise<{ saiuDoCelular: boolean } | null> {
  try {
    return await conexao.desconectar(apagar);
  } catch (e) {
    if (!(e instanceof ErroWhatsapp) || e.codigo !== 'em_uso') throw e;
    err(
      'Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora, então não desconectei nem apaguei nada. ' +
        'Feche os outros aplicativos (ou espere uns 3 minutos) e rode este comando de novo.',
    );
    return null;
  }
}

async function sair(s: Sessao): Promise<number> {
  const { conexao } = s.deps();
  const { estado } = conexao.estado();
  const apagar = await s.confirmar('Apagar também o histórico e as transcrições guardados neste computador?');
  if (estado === 'nao_conectado' && !apagar) {
    out('Seu WhatsApp não está conectado neste computador; não há o que desconectar.');
    return 0;
  }
  out('Desconectando... (pode levar alguns segundos)');
  const r = await desconectarOuExplicar(conexao, apagar);
  if (!r) return 1;
  out(
    apagar
      ? 'Pronto: este computador foi desconectado do seu WhatsApp e os dados guardados aqui foram apagados.'
      : 'Pronto: este computador foi desconectado do seu WhatsApp. O histórico guardado continua aqui.',
  );
  if (!r.saiuDoCelular) out(AVISO_CELULAR);
  return 0;
}

async function desinstalar(s: Sessao): Promise<number> {
  const clientes = detectar();
  if (clientes.length > 0) {
    out('Tirando a configuração do WhatsApp destes aplicativos (onde ela existia):');
    for (const c of clientes) {
      try {
        removerDe(c.id, c.arquivo);
        out(`  - ${c.nome}`);
      } catch (e) {
        err(`  - ${e instanceof ErroConfiguracao ? e.message : `${c.nome}: erro inesperado (${descreverErro(e)}). ${ERRO_INESPERADO}`}`);
      }
    }
  }

  const pasta = pastaDeDados();
  if (existsSync(pasta)) {
    const apagar = await s.confirmar(
      `Apagar também a pasta de dados (${pasta}), com o histórico e as transcrições, e desconectar este computador do seu WhatsApp?`,
    );
    if (apagar) {
      out('Desconectando e apagando... (pode levar alguns segundos)');
      const r = await desconectarOuExplicar(s.deps().conexao, true);
      if (!r) return 1;
      await s.encerrar();
      // Só o que é nosso, e a trava só se ninguém vivo a segura; a pasta sai se ficar vazia
      // (MCP_WHATSAPP_PASTA pode apontar para uma pasta com outras coisas).
      const trava = new Trava(path.join(pasta, 'trava'));
      if (!trava.emUsoPorOutro()) rmSync(path.join(pasta, 'trava'), { force: true });
      try {
        rmdirSync(pasta);
      } catch {
        // sobrou algo
      }
      out('Dados apagados.');
      if (!r.saiuDoCelular) out(AVISO_CELULAR);
    } else {
      out(`Os dados ficaram em ${pasta}. Para apagá-los depois, rode este comando de novo.`);
    }
  }
  out('Feche e abra de novo os aplicativos para a mudança valer.');
  return 0;
}

// ---------- entrada ----------

/**
 * Roda a linha de comando. Devolve o código de saída, ou null no modo servidor (o processo segue
 * no ar atendendo o cliente MCP).
 */
export async function executarCli(args: string[]): Promise<number | null> {
  const [comando, ...resto] = args;
  if (comando === undefined) return servir();
  if (['--ajuda', 'ajuda', '-h', '--help'].includes(comando)) {
    process.stdout.write(ajuda());
    return 0;
  }

  let rodar: ((s: Sessao) => Promise<number>) | undefined;
  if (comando === 'parear') {
    const a = argumentosDoParear(resto);
    if (a) rodar = (s) => parear(s, a.numero);
  } else if (resto.length === 0) {
    const semArgumentos: Record<string, (s: Sessao) => Promise<number>> = { instalar, status, sair, desinstalar };
    rodar = Object.hasOwn(semArgumentos, comando) ? semArgumentos[comando] : undefined;
  }
  if (!rodar) {
    process.stderr.write(`Comando desconhecido: ${args.join(' ')}\n\n${ajuda()}`);
    return 1;
  }

  const s = new Sessao();
  const interromper = () => {
    void s.encerrar().finally(() => process.exit(130));
  };
  process.once('SIGINT', interromper);
  try {
    return await rodar(s);
  } catch (e) {
    if (e instanceof ErroWhatsapp || e instanceof ErroEntrada) err(e.message);
    else err(`Erro inesperado (${descreverErro(e)}). ${ERRO_INESPERADO}`);
    return 1;
  } finally {
    process.off('SIGINT', interromper);
    await s.encerrar();
  }
}
