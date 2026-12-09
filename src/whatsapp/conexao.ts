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
import { Trava } from './trava.js';
import { ErroWhatsapp, type Conexao, type EstadoWhatsapp, type SocketMinimo } from './tipos.js';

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
 * - Pareamento e sincronização inicial suspendem a ociosidade até 100% ou TETO_SYNC_INICIAL_MS,
 *   contado do início do pareamento.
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
  private conectando: Promise<'ok' | 'sem_trava' | 'sem_pendentes'> | null = null;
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
    this.trava = new Trava(path.join(o.pasta, 'trava'));
    this.logger = criarLogger();
  }

  // ---------- estado ----------

  estado(): { estado: EstadoWhatsapp; progresso: number | null; ultimaSincronizacao: number | null } {
    if (this.encerrada) return { estado: 'nao_conectado', progresso: null, ultimaSincronizacao: null };
    const p = this.armazem.lerEstado('sync_progresso');
    return { estado: this.estadoAtual(), progresso: p == null ? null : Number(p), ultimaSincronizacao: this.dadosAte() };
  }

  private estadoAtual(): EstadoWhatsapp {
    if (this.pareando || this.emSyncInicial) return 'sincronizando';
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
    if (!this.sessao.pareado()) throw new ErroWhatsapp('nao_conectado', MSG_NAO_CONECTADO);
  }

  /**
   * Garante o socket e espera as pendências. Chamadas simultâneas recebem a mesma promessa;
   * quem chega depois espera só o que falta do prazo.
   */
  private conectar(): Promise<'ok' | 'sem_trava' | 'sem_pendentes'> {
    if (this.sock && this.pendentesOk) return Promise.resolve('ok');
    if (this.conectando) return this.conectando;
    this.conectando = (async () => {
      if (!this.sock) {
        if (!(await this.obterTrava())) return 'sem_trava' as const;
        this.ligarSocket();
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
    this.emSyncInicial = true;
    this.armazem.gravarEstado('sync_progresso', '0');
    this.limparTeto();
    this.timerTeto = setTimeout(() => this.aoTeto(), TETO_SYNC_INICIAL_MS);
    this.timerTeto.unref?.();
    this.sessao.apagar(); // antes do socket: ele lê as credenciais novas ao ser criado
    this.ligarSocket();

    if (!(await this.sinalQr.esperar(ESPERA_QR_MS)) || !this.sock) {
      this.abortarPareamento();
      throw new ErroWhatsapp('falha', MSG_QR_NAO_CHEGOU);
    }
  }

  /** Pareamento que não terminou: fecha tudo e não deixa credenciais pela metade. */
  private abortarPareamento(): void {
    const estava = this.pareando != null;
    this.pareando = null;
    this.qr = null;
    this.emSyncInicial = false;
    this.limparTeto();
    this.pararTudo();
    if (estava) this.sessao.apagar();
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

  private ligarSocket(): void {
    const sock = this.criarSocket({
      auth: this.sessao.state,
      logger: this.logger,
      browser: Browsers.macOS('Desktop'),
      syncFullHistory: true,
      markOnlineOnConnect: false,
      getMessage: async (key) => this.mensagemGuardada(key),
    });
    this.sock = sock;
    this.aberto = false;
    this.pendentesOk = false;
    const desligarSync = ligarSincronizador(sock.ev, this.armazem, (p) => this.aoProgresso(p), this.agora);
    const aoCreds = () => this.sessao.salvarCreds();
    const aoConexao = (u: Partial<ConnectionState>) => this.aoAtualizarConexao(sock, u);
    sock.ev.on('creds.update', aoCreds);
    sock.ev.on('connection.update', aoConexao);
    this.desligarSocket = () => {
      desligarSync();
      sock.ev.off('creds.update', aoCreds);
      sock.ev.off('connection.update', aoConexao);
    };
    this.tocar();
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
      if (this.pareando) {
        // pareamento concluído; a sincronização inicial segue (emSyncInicial)
        this.pareando = null;
        this.qr = null;
        this.armazem.gravarEstado('sessao_encerrada', '0');
      }
      this.sinalAberto.disparar(true);
      this.tocar();
    }
    if (u.receivedPendingNotifications === true) {
      this.pendentesOk = true;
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
      this.ligarSocket(); // normal logo depois de parear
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
      this.pararTudo();
      this.sessao.apagar();
      this.armazem.gravarEstado('sessao_encerrada', '1');
      return;
    }
    if ((this.emAndamento > 0 || this.emSyncInicial) && !this.jaReabriu) {
      this.logger.warn(`conexão caiu (código ${codigo ?? '-'}); reabrindo`);
      this.jaReabriu = true;
      this.ligarSocket();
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
      if (this.emAndamento > 0) this.tocar();
      else this.pararTudo();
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
    if (this.timerRenovar) clearInterval(this.timerRenovar);
    this.timerRenovar = setInterval(() => {
      if (!this.trava.dona()) {
        // outro processo tomou a trava (a nossa ficou velha): não pode haver dois sockets
        this.logger.warn('trava perdida; fechando a conexão');
        this.pararTudo();
        return;
      }
      this.trava.renovar();
    }, VIDA_TRAVA_MS / 3);
    this.timerRenovar.unref?.();
    return true;
  }

  /** Fecha o socket (se houver), solta a trava e acorda quem espera com "não deu". */
  private pararTudo(): void {
    if (this.timerOcioso) clearTimeout(this.timerOcioso);
    this.timerOcioso = null;
    const sock = this.sock;
    this.desligarSocket?.();
    this.desligarSocket = null;
    this.sock = null;
    this.aberto = false;
    this.pendentesOk = false;
    if (sock) void sock.end(undefined).catch(() => {});
    if (this.timerRenovar) clearInterval(this.timerRenovar);
    this.timerRenovar = null;
    this.trava.liberar();
    this.sinalPendentes.disparar(false);
    this.sinalAberto.disparar(false);
    this.sinalQr.disparar(false);
  }

  // ---------- saída ----------

  /**
   * Tira o aparelho do celular (`logout`) se der para conectar; senão só apaga a sessão local.
   * Com `apagarDados`, fecha o banco e apaga dados.db (+ -wal/-shm), modelos/ e qr.png.
   */
  async desconectar(apagarDados: boolean): Promise<void> {
    if (this.encerrada) return;
    this.pareando = null;
    this.qr = null;
    this.emSyncInicial = false;
    this.limparTeto();

    if (this.sessao.pareado()) {
      const sock = await this.socketParaSair();
      if (sock) {
        // tira os ouvintes antes: o close com loggedOut do logout não pode virar sessao_encerrada
        this.desligarSocket?.();
        this.desligarSocket = null;
        this.sock = null;
        try {
          await sock.logout();
        } catch (e) {
          this.logger.warn({ err: e }, 'logout falhou; apagando só a sessão local');
        }
        void sock.end(undefined).catch(() => {});
      }
    }
    this.pararTudo();
    this.sessao.apagar();
    this.armazem.gravarEstado('sessao_encerrada', '0');

    if (apagarDados) {
      this.encerrada = true;
      this.db.close();
      for (const nome of ['dados.db', 'dados.db-wal', 'dados.db-shm', 'qr.png']) {
        rmSync(path.join(this.pasta, nome), { force: true });
      }
      rmSync(path.join(this.pasta, 'modelos'), { recursive: true, force: true });
    }
  }

  /** Socket aberto para o logout: o atual, ou um novo se a trava estiver livre. */
  private async socketParaSair(): Promise<SocketMinimo | null> {
    if (!this.sock) {
      if (!(await this.obterTrava())) return null;
      this.ligarSocket();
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
