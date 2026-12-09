import { rmSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import pino from 'pino';
import makeWASocket, { Browsers, DisconnectReason, downloadMediaMessage } from 'baileys';
import type { ConnectionState, proto, UserFacingSocketConfig, WAMessage, WAMessageKey } from 'baileys';
import type { Armazem } from '../armazem/armazem.js';
import {
  ESPERA_PENDENTES_MS,
  ESPERA_TRAVA_MS,
  FRESCOR_MS,
  OCIOSIDADE_MS,
  TETO_SYNC_INICIAL_MS,
  VIDA_TRAVA_MS,
} from '../config.js';
import type { LinhaMensagem } from '../dominio/tipos.js';
import { usarSessaoSqlite } from './sessao.js';
import { ligarSincronizador } from './sincronizador.js';
import { Trava, type OpcoesTrava } from './trava.js';
import { ErroWhatsapp, LEMBRETE_CELULAR, type Conexao, type EstadoWhatsapp, type SocketMinimo } from './tipos.js';

/** Quanto esperar o primeiro QR de um socket novo antes de desistir do pareamento. */
const ESPERA_QR_MS = 20_000;

const MSG_NAO_CONECTADO =
  'Seu WhatsApp ainda não está conectado. Peça: "conecta meu WhatsApp" e informe seu número com DDD.';
const MSG_SESSAO_ENCERRADA =
  'O WhatsApp foi desconectado pelo celular. Peça: "conecta meu WhatsApp" e informe seu número com DDD para conectar de novo.';
const MSG_PAREANDO = 'O pareamento ainda está em andamento. Confirme no celular e tente de novo em instantes.';
const MSG_EM_USO = 'O WhatsApp está em uso por outro aplicativo; tente de novo em instantes.';
const MSG_SEM_CONEXAO = 'Não consegui conectar ao WhatsApp agora; tente de novo em instantes.';
const MSG_JA_CONECTADO =
  'Seu WhatsApp já está conectado. Para usar outro número, peça primeiro para desconectar o WhatsApp.';
const MSG_MIDIA_INDISPONIVEL = 'A mídia não está mais disponível no WhatsApp (mensagem antiga).';
const MSG_MIDIA_FALHOU = 'Não consegui baixar a mídia agora; tente de novo em instantes.';
const MSG_QR_NAO_CHEGOU = 'O WhatsApp não respondeu ao pedido de pareamento. Tente de novo em instantes.';
const MSG_EM_USO_AO_SAIR =
  'Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora. Feche-o ou espere uns 3 minutos e peça de novo para desconectar.';
const MSG_NAO_APAGOU =
  'A sessão deste computador foi encerrada, mas não consegui apagar os dados guardados: outro aplicativo (Claude, Cursor...) está com eles abertos. Feche os outros aplicativos e peça de novo para desconectar apagando os dados.';
const MSG_ENCERRADA =
  'O WhatsApp foi desconectado e os dados foram apagados. Reinicie o aplicativo e peça: "conecta meu WhatsApp".';

/** Interface de logger do Baileys (não é exportada pelo índice do pacote). */
type ILogger = NonNullable<UserFacingSocketConfig['logger']>;

const NIVEIS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

/**
 * Logger do Baileys: pino no stderr, nível de MCP_WHATSAPP_LOG (padrão warn).
 *
 * O Baileys põe chaves de mensagem, JIDs e números nos objetos e às vezes no texto do log. Por
 * isso este envoltório descarta o objeto (fica só o nome do erro, se houver), descarta os
 * `bindings` de `child()` e troca no texto qualquer JID ou sequência longa de dígitos.
 */
export function criarLogger(
  nivel: string | undefined = process.env.MCP_WHATSAPP_LOG,
  destino: pino.DestinationStream = pino.destination({ fd: 2, sync: true }),
): ILogger {
  const base = pino({ level: nivel && NIVEIS.includes(nivel) ? nivel : 'warn', base: undefined }, destino);
  return envolver(base);
}

const limparTexto = (s: string) =>
  s
    .replace(/[^\s"'`,;()[\]{}]+@(s\.whatsapp\.net|c\.us|lid|g\.us|broadcast|newsletter)\b/g, '[jid]')
    .replace(/\+?\d[\d\s.-]{6,}\d/g, '[número]');

function nomeDoErro(obj: unknown): string | undefined {
  if (obj instanceof Error) return obj.name;
  if (obj && typeof obj === 'object') {
    const o = obj as Record<string, unknown>;
    for (const k of ['err', 'error', 'trace']) if (o[k] instanceof Error) return (o[k] as Error).name;
  }
  return undefined;
}

function envolver(b: pino.Logger): ILogger {
  const emitir = (nivel: 'trace' | 'debug' | 'info' | 'warn' | 'error', obj: unknown, msg?: string) => {
    if (!b.isLevelEnabled(nivel)) return;
    const texto = typeof obj === 'string' ? obj : (msg ?? '');
    const erro = nomeDoErro(obj);
    b[nivel](erro ? { erro } : {}, limparTexto(texto));
  };
  return {
    get level() { return b.level; },
    set level(v: string) { b.level = v; },
    child: () => envolver(b.child({})),
    trace: (o: unknown, m?: string) => emitir('trace', o, m),
    debug: (o: unknown, m?: string) => emitir('debug', o, m),
    info: (o: unknown, m?: string) => emitir('info', o, m),
    warn: (o: unknown, m?: string) => emitir('warn', o, m),
    error: (o: unknown, m?: string) => emitir('error', o, m),
  };
}

/** Espera de um acontecimento, com prazo. Disparar resolve todas as esperas pendentes. */
class Sinal {
  private esperas = new Set<(ok: boolean) => void>();

  esperar(ms: number): Promise<boolean> {
    return new Promise((resolver) => {
      const fim = (ok: boolean) => {
        clearTimeout(prazo);
        this.esperas.delete(fim);
        resolver(ok);
      };
      const prazo = setTimeout(() => fim(false), ms);
      this.esperas.add(fim);
    });
  }

  disparar(ok: boolean): void {
    for (const fim of [...this.esperas]) fim(ok);
  }
}

const codigoDoFechamento = (u: Partial<ConnectionState>): number | undefined =>
  (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

/** `end()` sem deixar exceção (síncrona ou da promessa) escapar. */
const encerrarSock = (s: SocketMinimo) => {
  Promise.resolve()
    .then(() => s.end(undefined))
    .catch(() => {});
};

const chaveDe = (m: LinhaMensagem): WAMessageKey => ({
  remoteJid: m.jid,
  id: m.id,
  fromMe: m.deMim,
  ...(m.participante ? { participant: m.participante } : {}),
});

export type OpcoesConexao = {
  armazem: Armazem;
  db: DatabaseSync;
  /** Pasta de dados: `trava`, `dados.db`, `modelos/` e `qr.png`. */
  pasta: string;
  criarSocket?: (cfg: UserFacingSocketConfig) => SocketMinimo;
  agora?: () => number;
  /** Para testes: simular outro processo (pid) disputando a mesma trava. */
  trava?: OpcoesTrava;
};

export function criarConexao(o: OpcoesConexao): Conexao {
  return new ConexaoBaileys(o);
}

/**
 * Conexão sob demanda com o WhatsApp.
 *
 * - Abre o socket só quando uma ferramenta precisa (dados velhos ou envio) e fecha depois de
 *   OCIOSIDADE_MS sem uso. Só o dono da trava de arquivo abre o socket; a trava é renovada a
 *   cada VIDA_TRAVA_MS / 3 enquanto o socket existe.
 * - Pedidos simultâneos dividem a mesma promessa de conexão (`conectando`).
 * - `em_uso_por_outro_app`: depois de uma tentativa frustrada de pegar a trava, o estado fica
 *   assim até uma tentativa dar certo ou por OCIOSIDADE_MS (o tempo que o outro processo leva
 *   para soltar a trava se ninguém mais usar).
 * - Quem tem o socket aberto e em dia marca `ultima_sincronizacao` a cada renovação da trava. Os
 *   outros processos leem o mesmo banco: com essa marca fresca, respondem como atualizados; com
 *   ela velha e a trava viva com outro, respondem do banco na hora, sem esperar a trava.
 * - Pareamento e sincronização inicial suspendem a ociosidade até 100% ou TETO_SYNC_INICIAL_MS,
 *   contado do início do pareamento.
 * - Vários processos (um por cliente MCP) dividem o banco. Sem socket próprio, as credenciais são
 *   relidas do banco antes de cada decisão (estado, exigir pareado, pareamento) e logo depois de
 *   pegar a trava, antes de criar o socket: outro processo pode ter pareado, atualizado as chaves
 *   ou apagado a sessão. Com o socket aberto vale a cópia em memória, que é a que o Baileys usa.
 * - Depois de `desconectar(true)` o banco está fechado e apagado: a instância não serve mais.
 *   `estado()` responde `nao_conectado`, as operações lançam `nao_conectado` e `fechar()` não
 *   faz nada. Quem usa (montar.ts) cria banco, armazém e conexão novos.
 */
class ConexaoBaileys implements Conexao {
  private readonly armazem: Armazem;
  private readonly db: DatabaseSync;
  private readonly pasta: string;
  private readonly criarSocket: (cfg: UserFacingSocketConfig) => SocketMinimo;
  private readonly agora: () => number;
  private readonly sessao: ReturnType<typeof usarSessaoSqlite>;
  private readonly trava: Trava;
  private readonly logger: ILogger;

  private sock: SocketMinimo | null = null;
  private desligarSocket: (() => void) | null = null;
  private aberto = false;
  private pendentesOk = false;
  private conectando: Promise<'ok' | 'sem_trava' | 'sem_pendentes' | 'falhou'> | null = null;
  private emAndamento = 0;
  private jaReabriu = false;
  private semTravaEm: number | null = null;

  private pareando: 'codigo' | 'qr' | null = null;
  private qr: string | null = null;
  private emSyncInicial = false;
  private encerrada = false;

  private timerOcioso: ReturnType<typeof setTimeout> | null = null;
  private timerRenovar: ReturnType<typeof setInterval> | null = null;
  private timerTeto: ReturnType<typeof setTimeout> | null = null;

  private readonly sinalPendentes = new Sinal();
  private readonly sinalAberto = new Sinal();
  private readonly sinalQr = new Sinal();

  constructor(o: OpcoesConexao) {
    this.armazem = o.armazem;
    this.db = o.db;
    this.pasta = o.pasta;
    this.criarSocket = o.criarSocket ?? ((cfg) => makeWASocket(cfg));
    this.agora = o.agora ?? Date.now;
    this.sessao = usarSessaoSqlite(o.db);
    this.trava = new Trava(path.join(o.pasta, 'trava'), o.trava);
    this.logger = criarLogger();
  }

  // ---------- estado ----------

  estado(): { estado: EstadoWhatsapp; progresso: number | null; ultimaSincronizacao: number | null } {
    if (this.encerrada) return { estado: 'nao_conectado', progresso: null, ultimaSincronizacao: null };
    const p = this.armazem.lerEstado('sync_progresso');
    return { estado: this.estadoAtual(), progresso: p == null ? null : Number(p), ultimaSincronizacao: this.dadosAte() };
  }

  /** Relê as credenciais do banco quando este processo não tem socket (ver comentário da classe). */
  private atualizarCreds(): void {
    if (!this.sock) this.sessao.recarregar();
  }

  private estadoAtual(): EstadoWhatsapp {
    if (this.pareando || this.emSyncInicial) return 'sincronizando';
    this.atualizarCreds();
    if (this.armazem.lerEstado('sessao_encerrada') === '1') return 'sessao_encerrada';
    if (!this.sessao.pareado()) return 'nao_conectado';
    if (this.semTravaEm != null && this.agora() - this.semTravaEm < OCIOSIDADE_MS && !this.trava.dona()) {
      return 'em_uso_por_outro_app';
    }
    return 'pronto';
  }

  private ultimaMs(): number | null {
    const v = this.armazem.lerEstado('ultima_sincronizacao');
    return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
  }

  /**
   * A marca é um extra para os outros apps (ver comentário da classe). Se o banco estiver ocupado
   * (SQLITE_BUSY depois da espera), fica para a próxima vez em vez de quebrar quem chamou.
   */
  private marcarSincronizacao(): void {
    try {
      this.armazem.gravarEstado('ultima_sincronizacao', String(this.agora()));
    } catch (e) {
      this.logger.warn({ err: e }, 'não consegui marcar a sincronização; fica para a próxima');
    }
  }

  /**
   * Roda `fn` sem deixar exceção escapar. Serve para timers e eventos do socket: ali uma exceção
   * (um SQLITE_BUSY, por exemplo) não teria quem a pegasse e derrubaria o servidor inteiro.
   */
  private semDerrubar(onde: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.logger.warn({ err: e }, `falha em ${onde}; seguindo`);
    }
  }

  /** `ultima_sincronizacao` em segundos (está gravada em ms). */
  private dadosAte(): number | null {
    const ms = this.ultimaMs();
    return ms == null ? null : Math.floor(ms / 1000);
  }

  qrAtual(): string | null {
    return this.pareando === 'qr' ? this.qr : null;
  }

  // ---------- leitura ----------

  async garantirAtualizado(): Promise<{ atualizado: boolean; dadosAte: number | null }> {
    this.exigirPareado();
    if (this.sock && this.pendentesOk) {
      this.tocar();
      return { atualizado: true, dadosAte: this.dadosAte() };
    }
    const ultima = this.ultimaMs();
    if (ultima != null && this.agora() - ultima < FRESCOR_MS) {
      this.tocar();
      return { atualizado: true, dadosAte: this.dadosAte() };
    }
    if (!this.sock && this.trava.emUsoPorOutro()) {
      // Outro app está com a conexão: enquanto ela está aberta, ele mantém o banco (que é o mesmo)
      // em dia e marca a sincronização. Esperar a trava só atrasaria a resposta.
      this.semTravaEm = this.agora();
      return { atualizado: false, dadosAte: this.dadosAte() };
    }
    this.emAndamento++;
    this.tocar();
    try {
      const r = await this.conectar();
      return { atualizado: r === 'ok', dadosAte: this.dadosAte() };
    } finally {
      this.emAndamento--;
      this.tocar();
    }
  }

  // ---------- operações que exigem o socket ----------

  async enviarTexto(jid: string, texto: string, citada?: LinhaMensagem): Promise<{ id: string }> {
    return this.comSocket(async (sock) => {
      const opcoes = citada
        ? { quoted: { key: chaveDe(citada), message: citada.conteudo } as WAMessage }
        : undefined;
      const r = await sock.sendMessage(jid, { text: texto }, opcoes);
      const id = r?.key?.id;
      if (!id) throw new ErroWhatsapp('falha', 'O WhatsApp não confirmou o envio. Confira no celular antes de tentar de novo.');
      return { id };
    });
  }

  async marcarLidas(jid: string, itens: { id: string; participante: string | null }[]): Promise<void> {
    await this.comSocket((sock) =>
      sock.readMessages(
        itens.map((i) => ({ remoteJid: jid, id: i.id, fromMe: false, ...(i.participante ? { participant: i.participante } : {}) })),
      ),
    );
  }

  async baixarMidia(m: LinhaMensagem): Promise<Uint8Array> {
    return this.comSocket(async (sock) => {
      try {
        const msg = { key: chaveDe(m), message: m.conteudo } as WAMessage;
        return await downloadMediaMessage(msg, 'buffer', {}, {
          reuploadRequest: (x) => sock.updateMediaMessage(x),
          logger: this.logger,
        });
      } catch (e) {
        const err = e as { output?: { statusCode?: number }; status?: number; message?: string };
        const status = err?.output?.statusCode ?? err?.status;
        if (status === 404 || status === 410 || /media not found/i.test(err?.message ?? '')) {
          throw new ErroWhatsapp('midia_indisponivel', MSG_MIDIA_INDISPONIVEL);
        }
        this.logger.warn({ err: e }, 'falha ao baixar mídia');
        throw new ErroWhatsapp('falha', MSG_MIDIA_FALHOU);
      }
    });
  }

  async numeroNoWhatsapp(digitos: string): Promise<{ existe: boolean; jid: string | null }> {
    return this.comSocket(async (sock) => {
      const [r] = (await sock.onWhatsApp(digitos.replace(/\D/g, ''))) ?? [];
      return r?.exists ? { existe: true, jid: r.jid } : { existe: false, jid: null };
    });
  }

  private async comSocket<T>(fn: (sock: SocketMinimo) => Promise<T>): Promise<T> {
    this.exigirPareado();
    this.emAndamento++;
    this.tocar();
    try {
      const r = await this.conectar();
      if (r === 'sem_trava') throw new ErroWhatsapp('em_uso', MSG_EM_USO);
      const sock = this.sock;
      if (!sock || !this.aberto) throw new ErroWhatsapp('falha', MSG_SEM_CONEXAO);
      return await fn(sock);
    } finally {
      this.emAndamento--;
      this.tocar();
    }
  }

  private exigirPareado(): void {
    if (this.encerrada) throw new ErroWhatsapp('nao_conectado', MSG_ENCERRADA);
    if (this.pareando) throw new ErroWhatsapp('nao_conectado', MSG_PAREANDO);
    if (this.armazem.lerEstado('sessao_encerrada') === '1') {
      throw new ErroWhatsapp('sessao_encerrada', MSG_SESSAO_ENCERRADA);
    }
    this.atualizarCreds();
    if (!this.sessao.pareado()) throw new ErroWhatsapp('nao_conectado', MSG_NAO_CONECTADO);
  }

  /**
   * Garante o socket e espera as pendências. Chamadas simultâneas recebem a mesma promessa;
   * quem chega depois espera só o que falta do prazo.
   */
  private conectar(): Promise<'ok' | 'sem_trava' | 'sem_pendentes' | 'falhou'> {
    if (this.sock && this.pendentesOk) return Promise.resolve('ok');
    if (this.conectando) return this.conectando;
    this.conectando = (async () => {
      if (!this.sock) {
        if (!(await this.obterTrava())) return 'sem_trava' as const;
        // outro caminho (desconectar) pode ter criado o socket enquanto esperávamos a trava
        if (!this.sock) {
          // outro app pode ter desconectado enquanto esperávamos: sem sessão, nada de socket
          if (!this.sessao.pareado()) {
            this.pararTudo();
            this.exigirPareado(); // lança nao_conectado ou sessao_encerrada
            throw new ErroWhatsapp('nao_conectado', MSG_NAO_CONECTADO);
          }
          try {
            this.ligarSocket();
          } catch {
            return 'falhou' as const; // a leitura segue pelo banco; o envio lança `falha`
          }
        }
      }
      return (await this.sinalPendentes.esperar(ESPERA_PENDENTES_MS)) ? ('ok' as const) : ('sem_pendentes' as const);
    })().finally(() => {
      this.conectando = null;
    });
    return this.conectando;
  }

  // ---------- pareamento ----------

  async parearPorCodigo(digitos: string): Promise<string> {
    await this.iniciarPareamento('codigo');
    const sock = this.sock;
    if (!sock) throw new ErroWhatsapp('falha', MSG_QR_NAO_CHEGOU);
    try {
      const codigo = (await sock.requestPairingCode(digitos.replace(/\D/g, ''))).replace(/[^0-9A-Za-z]/g, '');
      return `${codigo.slice(0, 4)}-${codigo.slice(4)}`;
    } catch (e) {
      this.logger.warn({ err: e }, 'pedido de código de pareamento recusado');
      this.abortarPareamento();
      throw new ErroWhatsapp('falha', 'O WhatsApp recusou o pedido de código. Confira o número com DDI e DDD e tente de novo.');
    }
  }

  async iniciarPareamentoQr(): Promise<void> {
    await this.iniciarPareamento('qr');
  }

  /**
   * Abre um socket com a sessão vazia e espera o primeiro QR. Só roda sem WhatsApp conectado
   * (`nao_conectado` ou `sessao_encerrada`).
   */
  private async iniciarPareamento(modo: 'codigo' | 'qr'): Promise<void> {
    if (this.encerrada) throw new ErroWhatsapp('falha', MSG_ENCERRADA);
    const atual = this.estadoAtual();
    if (atual === 'sincronizando') throw new ErroWhatsapp('falha', MSG_PAREANDO);
    if (atual !== 'nao_conectado' && atual !== 'sessao_encerrada') throw new ErroWhatsapp('falha', MSG_JA_CONECTADO);

    this.pareando = modo; // já marca, para um segundo pedido simultâneo ser recusado
    this.qr = null;
    if (!(await this.obterTrava())) {
      this.pareando = null;
      throw new ErroWhatsapp('em_uso', MSG_EM_USO);
    }
    // Enquanto esperávamos a trava, outro processo pode ter terminado um pareamento (as
    // credenciais acabaram de ser relidas em obterTrava). Apagar agora destruiria a sessão dele.
    if (this.sessao.pareado()) {
      this.pareando = null;
      this.pararTudo();
      throw new ErroWhatsapp('falha', MSG_JA_CONECTADO);
    }
    this.emSyncInicial = true;
    this.armazem.gravarEstado('sync_progresso', '0');
    this.limparTeto();
    this.timerTeto = setTimeout(
      () => this.semDerrubar('teto da sincronização', () => this.aoTeto()),
      TETO_SYNC_INICIAL_MS,
    );
    this.timerTeto.unref?.();
    this.sessao.apagar(); // antes do socket: ele lê as credenciais novas ao ser criado
    try {
      this.ligarSocket();
    } catch (e) {
      this.abortarPareamento();
      throw e;
    }

    if (!(await this.sinalQr.esperar(ESPERA_QR_MS)) || !this.sock) {
      this.abortarPareamento();
      throw new ErroWhatsapp('falha', MSG_QR_NAO_CHEGOU);
    }
  }

  /**
   * Pareamento que não terminou: fecha tudo e não deixa credenciais pela metade. Se o celular já
   * aceitou (pair-success gravou `account`), as credenciais valem: ficam, e a próxima operação
   * conecta com elas.
   */
  private abortarPareamento(): void {
    const estava = this.pareando != null;
    this.pareando = null;
    this.qr = null;
    this.emSyncInicial = false;
    this.limparTeto();
    this.pararTudo();
    if (!estava) return;
    if (this.sessao.pareado()) {
      this.sessao.salvarCreds();
      this.armazem.gravarEstado('sessao_encerrada', '0');
    } else {
      this.sessao.apagar();
    }
  }

  private aoTeto(): void {
    this.timerTeto = null;
    if (this.pareando) {
      this.abortarPareamento();
      return;
    }
    this.emSyncInicial = false;
    this.tocar();
  }

  private aoProgresso(p: number): void {
    if (p >= 100 && this.emSyncInicial && !this.pareando) {
      this.emSyncInicial = false;
      this.limparTeto();
      this.tocar();
    }
  }

  private limparTeto(): void {
    if (this.timerTeto) clearTimeout(this.timerTeto);
    this.timerTeto = null;
  }

  // ---------- socket ----------

  /**
   * Cria o socket e liga os ouvintes. Um socket anterior é encerrado antes: nunca há dois.
   * Se a criação falhar, fecha tudo (inclusive a trava, que senão ficaria sendo renovada para
   * sempre) e lança `falha`.
   */
  private ligarSocket(): void {
    this.largarSocket();
    let sock: SocketMinimo | null = null;
    let desligarSync: (() => void) | null = null;
    try {
      const novo = this.criarSocket({
        auth: this.sessao.state,
        logger: this.logger,
        browser: Browsers.macOS('Desktop'),
        syncFullHistory: true,
        markOnlineOnConnect: false,
        getMessage: async (key) => this.mensagemGuardada(key),
      });
      sock = novo;
      desligarSync = ligarSincronizador(novo.ev, this.armazem, (p) => this.aoProgresso(p), this.agora);
      const sync = desligarSync;
      const aoCreds = () => this.semDerrubar('creds.update', () => this.sessao.salvarCreds());
      const aoConexao = (u: Partial<ConnectionState>) =>
        this.semDerrubar('connection.update', () => this.aoAtualizarConexao(novo, u));
      novo.ev.on('creds.update', aoCreds);
      novo.ev.on('connection.update', aoConexao);
      this.desligarSocket = () => {
        sync();
        novo.ev.off('creds.update', aoCreds);
        novo.ev.off('connection.update', aoConexao);
      };
    } catch (e) {
      this.logger.warn({ err: e }, 'falha ao criar o socket');
      try { desligarSync?.(); } catch { /* o emissor já está quebrado */ }
      if (sock) encerrarSock(sock);
      this.desligarSocket = null;
      this.pararTudo();
      throw new ErroWhatsapp('falha', MSG_SEM_CONEXAO);
    }
    this.sock = sock;
    this.aberto = false;
    this.pendentesOk = false;
    this.tocar();
  }

  /** Reabertura vinda de um fechamento; se não der para criar o socket, desiste do que dependia dele. */
  private reabrir(): void {
    try {
      this.ligarSocket();
    } catch {
      if (this.pareando) this.abortarPareamento();
      this.emSyncInicial = false;
      this.limparTeto();
    }
  }

  /** Solta o socket atual (se houver): tira os ouvintes e encerra. Não mexe na trava. */
  private largarSocket(): void {
    const sock = this.sock;
    this.desligarSocket?.();
    this.desligarSocket = null;
    this.sock = null;
    this.aberto = false;
    this.pendentesOk = false;
    if (sock) encerrarSock(sock);
  }

  /** Para o Baileys reenviar ou decifrar: só devolve se o `fromMe` bate com a chave. */
  private mensagemGuardada(key: WAMessageKey): proto.IMessage | undefined {
    if (!key.id) return undefined;
    const m = (key.remoteJid ? this.armazem.mensagem(key.id, key.remoteJid) : null) ?? this.armazem.mensagem(key.id);
    if (!m || m.deMim !== !!key.fromMe || !m.conteudo) return undefined;
    return m.conteudo as proto.IMessage;
  }

  private aoAtualizarConexao(sock: SocketMinimo, u: Partial<ConnectionState>): void {
    if (sock !== this.sock) return; // evento de um socket que já largamos
    if (u.qr) {
      this.qr = u.qr;
      this.sinalQr.disparar(true);
    }
    if (u.connection === 'open') {
      this.aberto = true;
      this.jaReabriu = false;
      const acabouDeParear = this.pareando != null;
      if (acabouDeParear) {
        // pareamento concluído; a sincronização inicial segue (emSyncInicial)
        this.pareando = null;
        this.qr = null;
      }
      this.sinalAberto.disparar(true);
      this.tocar();
      // Por último e à parte: um banco ocupado aqui não pode impedir o resto da abertura.
      if (acabouDeParear) {
        try {
          this.armazem.gravarEstado('sessao_encerrada', '0');
        } catch (e) {
          this.logger.warn({ err: e }, 'não consegui gravar o fim do pareamento');
        }
      }
    }
    if (u.receivedPendingNotifications === true) {
      this.pendentesOk = true;
      this.marcarSincronizacao();
      this.sinalPendentes.disparar(true);
      this.tocar();
    }
    if (u.connection === 'close') this.aoFechar(codigoDoFechamento(u));
  }

  private aoFechar(codigo: number | undefined): void {
    // Com autoConnect (padrão) o Baileys já destruiu o socket: só largamos a referência.
    this.desligarSocket?.();
    this.desligarSocket = null;
    this.sock = null;
    this.aberto = false;
    this.pendentesOk = false;

    if (codigo === DisconnectReason.restartRequired) {
      this.reabrir(); // normal logo depois de parear
      return;
    }
    if (this.pareando) {
      this.logger.warn(`pareamento interrompido (código ${codigo ?? '-'})`);
      this.abortarPareamento();
      return;
    }
    if (codigo === DisconnectReason.loggedOut) {
      this.logger.warn('sessão encerrada pelo celular');
      this.emSyncInicial = false;
      this.limparTeto();
      // Trava só no fim, como em desconectar: ninguém relê as credenciais que vão ser apagadas.
      this.pararTudo(false);
      try {
        this.sessao.apagar();
        this.armazem.gravarEstado('sessao_encerrada', '1');
      } finally {
        this.trava.liberar();
      }
      return;
    }
    if ((this.emAndamento > 0 || this.emSyncInicial) && !this.jaReabriu) {
      this.logger.warn(`conexão caiu (código ${codigo ?? '-'}); reabrindo`);
      this.jaReabriu = true;
      this.reabrir();
      return;
    }
    this.logger.warn(`conexão fechada (código ${codigo ?? '-'})`);
    this.emSyncInicial = false;
    this.limparTeto();
    this.pararTudo();
  }

  /** Reinicia o timer de ociosidade; suspenso sem socket, no pareamento e na sincronização inicial. */
  private tocar(): void {
    if (this.timerOcioso) clearTimeout(this.timerOcioso);
    this.timerOcioso = null;
    if (!this.sock || this.pareando || this.emSyncInicial) return;
    this.timerOcioso = setTimeout(() => {
      this.timerOcioso = null;
      this.semDerrubar('ociosidade', () => {
        if (this.emAndamento > 0) this.tocar();
        else this.pararTudo();
      });
    }, OCIOSIDADE_MS);
    this.timerOcioso.unref?.();
  }

  private async obterTrava(): Promise<boolean> {
    const ok = await this.trava.adquirir(ESPERA_TRAVA_MS);
    if (!ok) {
      this.semTravaEm = this.agora();
      return false;
    }
    this.semTravaEm = null;
    // Credenciais do banco, não as que este processo leu antes: outro processo pode ter usado a
    // sessão (chaves, contadores, me.lid) enquanto a trava era dele.
    if (!this.sock) this.sessao.recarregar();
    if (this.timerRenovar) clearInterval(this.timerRenovar);
    this.timerRenovar = setInterval(() => {
      this.semDerrubar('renovação da trava', () => {
        if (!this.trava.dona()) {
          // outro processo tomou a trava (a nossa ficou velha): não pode haver dois sockets
          this.logger.warn('trava perdida; fechando a conexão');
          // Desfaz o pareamento ou a sincronização inicial daqui, mas sem apagar nem gravar
          // credenciais (como abortarPareamento faria): agora a sessão no banco é do outro.
          this.pareando = null;
          this.qr = null;
          this.emSyncInicial = false;
          this.limparTeto();
          this.pararTudo();
          return;
        }
        this.trava.renovar();
        // Conexão aberta e em dia: o banco está atualizado mesmo sem mensagem nova (outros apps
        // que leem o mesmo banco olham esta marca). É só um extra: se falhar, fica para a próxima.
        if (this.sock && this.pendentesOk) this.marcarSincronizacao();
      });
    }, VIDA_TRAVA_MS / 3);
    this.timerRenovar.unref?.();
    return true;
  }

  /**
   * Fecha o socket (se houver), solta a trava e acorda quem espera com "não deu". Com
   * `soltarTrava` false a trava fica com este processo; quem chama solta depois (desconectar).
   */
  private pararTudo(soltarTrava = true): void {
    if (this.timerOcioso) clearTimeout(this.timerOcioso);
    this.timerOcioso = null;
    this.largarSocket();
    if (this.timerRenovar) clearInterval(this.timerRenovar);
    this.timerRenovar = null;
    if (soltarTrava) this.trava.liberar();
    this.sinalPendentes.disparar(false);
    this.sinalAberto.disparar(false);
    this.sinalQr.disparar(false);
  }

  // ---------- saída ----------

  /**
   * Tira o aparelho do celular (`logout`) se der para conectar; senão só apaga a sessão local.
   * Com `apagarDados`, fecha o banco e apaga dados.db (+ -wal/-shm), modelos/ e qr.png.
   *
   * Se outro processo vivo segura a trava (está com o socket aberto ou pareando), não apaga nada
   * e lança `em_uso`: apagar a sessão ou o banco por baixo de um socket vivo deixaria o outro app
   * com chaves pela metade (parece conectado, mas não decifra mais nada).
   *
   * `saiuDoCelular` é false quando havia sessão e o logout não aconteceu (sem internet, por
   * exemplo): o aparelho pode continuar em Aparelhos conectados no celular.
   */
  async desconectar(apagarDados: boolean): Promise<{ saiuDoCelular: boolean }> {
    if (this.encerrada) return { saiuDoCelular: true };
    this.atualizarCreds();
    const pareado = this.sessao.pareado();
    if (!pareado && !this.sock && this.trava.emUsoPorOutro()) throw new ErroWhatsapp('em_uso', MSG_EM_USO_AO_SAIR);

    this.pareando = null;
    this.qr = null;
    this.emSyncInicial = false;
    this.limparTeto();

    let saiuDoCelular = !pareado;
    if (pareado) {
      const sock = await this.socketParaSair();
      if (sock) {
        // tira os ouvintes antes: o close com loggedOut do logout não pode virar sessao_encerrada
        this.desligarSocket?.();
        this.desligarSocket = null;
        this.sock = null;
        try {
          await sock.logout();
          saiuDoCelular = true;
        } catch (e) {
          this.logger.warn({ err: e }, 'logout falhou; apagando só a sessão local');
        }
        encerrarSock(sock);
      } else if (this.trava.emUsoPorOutro()) {
        throw new ErroWhatsapp('em_uso', MSG_EM_USO_AO_SAIR);
      } else if (!this.sock && !this.sessao.pareado()) {
        saiuDoCelular = true; // outro app desconectou enquanto esperávamos; não sobrou nada aqui
      }
    }
    // A trava só sai no fim: soltá-la antes deixaria outro app (que espera por ela) reler do banco
    // credenciais que estão para ser apagadas e abrir um socket com elas.
    this.pararTudo(false);
    try {
      this.sessao.apagar();
      this.armazem.gravarEstado('sessao_encerrada', '0');

      if (apagarDados) {
        this.encerrada = true;
        this.db.close();
        this.apagarArquivos(saiuDoCelular);
      }
    } finally {
      this.trava.liberar();
    }
    return { saiuDoCelular };
  }

  /**
   * Apaga os arquivos da pasta de dados. No Windows, um arquivo aberto por outro app (EBUSY/EPERM)
   * não sai; a pessoa fecha os outros apps e pede de novo (a sessão já foi apagada).
   */
  private apagarArquivos(saiuDoCelular: boolean): void {
    let falha: unknown = null;
    const apagar = (nome: string) => {
      try {
        rmSync(path.join(this.pasta, nome), { recursive: true, force: true });
      } catch (e) {
        falha ??= e;
      }
    };
    for (const nome of ['dados.db', 'dados.db-wal', 'dados.db-shm', 'qr.png', 'modelos']) apagar(nome);
    if (falha == null) return;
    const codigo = (falha as NodeJS.ErrnoException).code;
    if (codigo === 'EBUSY' || codigo === 'EPERM' || codigo === 'EACCES' || codigo === 'ENOTEMPTY') {
      throw new ErroWhatsapp('falha', saiuDoCelular ? MSG_NAO_APAGOU : `${MSG_NAO_APAGOU} ${LEMBRETE_CELULAR}`);
    }
    throw falha;
  }

  /**
   * Socket aberto para o logout: o atual, ou um novo se a trava estiver livre. Null se não deu
   * (trava com outro app, sem conexão, ou a sessão sumiu enquanto esperávamos a trava).
   */
  private async socketParaSair(): Promise<SocketMinimo | null> {
    if (!this.sock) {
      if (!(await this.obterTrava())) return null;
      if (!this.sock) {
        if (!this.sessao.pareado()) return null; // outro app já desconectou
        try {
          this.ligarSocket();
        } catch {
          return null;
        }
      }
    }
    if (!this.aberto && !(await this.sinalAberto.esperar(ESPERA_PENDENTES_MS))) return null;
    return this.sock;
  }

  async fechar(): Promise<void> {
    if (this.encerrada) return;
    if (this.pareando) this.abortarPareamento();
    this.emSyncInicial = false;
    this.limparTeto();
    this.pararTudo();
  }
}
