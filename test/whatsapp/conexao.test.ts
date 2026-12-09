import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadMediaMessage } from 'baileys';
import { abrirBanco } from '../../src/armazem/banco.js';
import { Armazem } from '../../src/armazem/armazem.js';
import { ESPERA_PENDENTES_MS, ESPERA_TRAVA_MS, OCIOSIDADE_MS, TETO_SYNC_INICIAL_MS, VIDA_TRAVA_MS } from '../../src/config.js';
import { criarConexao, criarLogger } from '../../src/whatsapp/conexao.js';
import { usarSessaoSqlite } from '../../src/whatsapp/sessao.js';
import type { Conexao } from '../../src/whatsapp/tipos.js';
import { linha } from '../ajuda/linhas.js';
import { socketFalso } from '../ajuda/socket-falso.js';

vi.mock('baileys', async (original) => ({
  ...(await original<typeof import('baileys')>()),
  downloadMediaMessage: vi.fn(),
}));

const NAO_CONECTADO =
  'Seu WhatsApp ainda não está conectado. Peça: "conecta meu WhatsApp" e informe seu número com DDD.';
const EM_USO = 'O WhatsApp está em uso por outro aplicativo; tente de novo em instantes.';
const AGORA = new Date('2026-12-09T12:00:00Z').getTime();
const ANTIGA_MS = AGORA - 10 * 60_000;
/** `account` só existe depois do pair-success; é o que marca a sessão como pareada. */
const CONTA = { details: Buffer.from('conta') };

let pasta: string;
let db: DatabaseSync;
let armazem: Armazem;
let sockets: ReturnType<typeof socketFalso>[];
let configs: any[];
let conexao: Conexao | null;

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA });
  vi.stubEnv('MCP_WHATSAPP_LOG', 'silent');
  pasta = mkdtempSync(path.join(os.tmpdir(), 'conexao-'));
  sockets = [];
  configs = [];
  conexao = null;
});

afterEach(async () => {
  await conexao?.fechar();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  try { db.close(); } catch { /* já fechado */ }
  rmSync(pasta, { recursive: true, force: true });
});

/** Fábrica de sockets falsos que registra em `sockets`/`configs`. */
const fabrica = (cfg: any) => {
  configs.push(cfg);
  const f = socketFalso();
  sockets.push(f);
  return f.sock;
};

function montar(o: { pareado?: boolean; ultimaMs?: number; arquivo?: boolean } = {}): Conexao {
  db = abrirBanco(o.arquivo ? path.join(pasta, 'dados.db') : ':memory:');
  armazem = new Armazem(db);
  if (o.pareado) {
    const s = usarSessaoSqlite(db);
    s.state.creds.me = { id: '5584900000001:1@s.whatsapp.net', name: 'Teste' };
    s.state.creds.account = CONTA;
    s.salvarCreds();
  }
  if (o.ultimaMs != null) armazem.gravarEstado('ultima_sincronizacao', String(o.ultimaMs));
  conexao = criarConexao({
    armazem,
    db,
    pasta,
    criarSocket: fabrica,
  });
  return conexao;
}

const caminhoTrava = () => path.join(pasta, 'trava');
const fechouCom = (statusCode: number) => ({
  connection: 'close',
  lastDisconnect: { error: Object.assign(new Error('x'), { output: { statusCode } }), date: new Date() },
});
const metodos = (i: number) => sockets[i].enviados.map((c) => c.metodo);

/** Abre a conexão de uma conexão pareada e sem dados frescos, até receber as pendências. */
async function abrirPronto(c: Conexao) {
  const p = c.garantirAtualizado();
  await vi.advanceTimersByTimeAsync(0);
  const s = sockets[sockets.length - 1];
  s.emitir('connection.update', { connection: 'open' });
  s.emitir('connection.update', { receivedPendingNotifications: true });
  return p;
}

describe('garantirAtualizado', () => {
  it('não pareado lança nao_conectado', async () => {
    const c = montar();
    await expect(c.garantirAtualizado()).rejects.toMatchObject({ codigo: 'nao_conectado', message: NAO_CONECTADO });
    expect(c.estado()).toEqual({ estado: 'nao_conectado', progresso: null, ultimaSincronizacao: null });
    expect(sockets).toHaveLength(0);
  });

  it('dados frescos não abrem socket', async () => {
    const ultima = AGORA - 10_000;
    const c = montar({ pareado: true, ultimaMs: ultima });
    expect(await c.garantirAtualizado()).toEqual({ atualizado: true, dadosAte: Math.floor(ultima / 1000) });
    expect(sockets).toHaveLength(0);
    expect(c.estado()).toMatchObject({ estado: 'pronto', ultimaSincronizacao: Math.floor(ultima / 1000) });
  });

  it('abre, espera pendentes e responde atualizado', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const r = await abrirPronto(c);
    expect(r.atualizado).toBe(true);
    expect(sockets).toHaveLength(1);
    expect(configs[0]).toMatchObject({ syncFullHistory: true, markOnlineOnConnect: false });
    expect(configs[0].browser).toEqual(['Mac OS', 'Desktop', expect.any(String)]);
    expect(JSON.parse(readFileSync(caminhoTrava(), 'utf8')).pid).toBe(process.pid);
    expect(c.estado().estado).toBe('pronto');

    // socket aberto: a próxima chamada responde na hora, sem outro socket
    expect((await c.garantirAtualizado()).atualizado).toBe(true);
    expect(sockets).toHaveLength(1);
  });

  it('getMessage lê o conteúdo guardado no armazém', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    armazem.gravarMensagens([linha({ id: 'G1', deMim: true, conteudo: { conversation: 'guardada' } })]);
    await abrirPronto(c);
    const getMessage = configs[0].getMessage;
    expect(await getMessage({ remoteJid: '5584900000001@s.whatsapp.net', id: 'G1', fromMe: true })).toEqual({
      conversation: 'guardada',
    });
    expect(await getMessage({ remoteJid: '5584900000001@s.whatsapp.net', id: 'G1', fromMe: false })).toBeUndefined();
    expect(await getMessage({ remoteJid: 'x@s.whatsapp.net', id: 'NAO_EXISTE', fromMe: true })).toBeUndefined();
  });

  it('estouro de pendentes responde com dadosAte', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const p = c.garantirAtualizado();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { connection: 'open' });
    await vi.advanceTimersByTimeAsync(ESPERA_PENDENTES_MS);
    expect(await p).toEqual({ atualizado: false, dadosAte: Math.floor(ANTIGA_MS / 1000) });
  });

  it('fecha e libera a trava depois de OCIOSIDADE_MS', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    await vi.advanceTimersByTimeAsync(OCIOSIDADE_MS / 2);
    await c.garantirAtualizado(); // reinicia o timer
    await vi.advanceTimersByTimeAsync(OCIOSIDADE_MS - 1);
    expect(metodos(0)).not.toContain('end');
    expect(existsSync(caminhoTrava())).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(metodos(0)).toContain('end');
    expect(existsSync(caminhoTrava())).toBe(false);
    // o close emitido pelo end() não reabre nem muda o estado
    expect(sockets).toHaveLength(1);
    expect(c.estado().estado).toBe('pronto');
  });

  it('duas chamadas simultâneas abrem um socket só', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const p1 = c.garantirAtualizado();
    const p2 = c.garantirAtualizado();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(1);
    sockets[0].emitir('connection.update', { connection: 'open' });
    sockets[0].emitir('connection.update', { receivedPendingNotifications: true });
    expect((await p1).atualizado).toBe(true);
    expect((await p2).atualizado).toBe(true);
    expect(sockets).toHaveLength(1);
  });

  it('outro processo com a trava: leitura segue com atualizado false, envio lança em_uso', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));

    const p = c.garantirAtualizado();
    await vi.advanceTimersByTimeAsync(ESPERA_TRAVA_MS + 500);
    expect(await p).toEqual({ atualizado: false, dadosAte: Math.floor(ANTIGA_MS / 1000) });
    expect(c.estado().estado).toBe('em_uso_por_outro_app');

    // a trava continua viva: o outro processo renova
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    const envio = c.enviarTexto('5584900000002@s.whatsapp.net', 'oi').catch((e) => e);
    await vi.advanceTimersByTimeAsync(ESPERA_TRAVA_MS + 500);
    expect(await envio).toMatchObject({ codigo: 'em_uso', message: EM_USO });
    expect(sockets).toHaveLength(0);
  });
});

describe('outro app com a conexão aberta', () => {
  const vivo = () => true;

  /** A e B no mesmo banco; B abre a conexão e fica com a trava. */
  async function doisApps() {
    db = abrirBanco(path.join(pasta, 'dados.db'));
    armazem = new Armazem(db);
    const s = usarSessaoSqlite(db);
    s.state.creds.me = { id: '5584900000001:1@s.whatsapp.net', name: 'Teste' };
    s.state.creds.account = CONTA;
    s.salvarCreds();
    armazem.gravarEstado('ultima_sincronizacao', String(ANTIGA_MS));
    const dbB = abrirBanco(path.join(pasta, 'dados.db'));
    const b = criarConexao({ armazem: new Armazem(dbB), db: dbB, pasta, criarSocket: fabrica, trava: { pid: 900002, vivo } });
    const a = criarConexao({ armazem, db, pasta, criarSocket: fabrica, trava: { pid: 900001, vivo } });
    conexao = a;
    await abrirPronto(b);
    return { a, b, fim: async () => { await b.fechar(); dbB.close(); } };
  }

  it('com a conexão do outro app em dia, a leitura responde na hora como atualizada', async () => {
    const { a, fim } = await doisApps();
    try {
      // Mesmo sem mensagem nova, o outro app marca a sincronização enquanto a conexão dele está aberta.
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      let r: unknown = null;
      void a.garantirAtualizado().then((x) => (r = x));
      await vi.advanceTimersByTimeAsync(0);
      expect(r).toMatchObject({ atualizado: true });
      expect((r as { dadosAte: number }).dadosAte).toBeGreaterThanOrEqual(Math.floor((Date.now() - 60_000) / 1000));
      expect(sockets).toHaveLength(1);
    } finally {
      await fim();
    }
  });

  it('com dados velhos e o outro app segurando a trava, não espera a trava: responde do banco', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    let r: unknown = null;
    void c.garantirAtualizado().then((x) => (r = x));
    await vi.advanceTimersByTimeAsync(0);
    expect(r).toEqual({ atualizado: false, dadosAte: Math.floor(ANTIGA_MS / 1000) });
    expect(c.estado().estado).toBe('em_uso_por_outro_app');
    expect(sockets).toHaveLength(0);
  });

  it('pendências recebidas marcam a sincronização', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    expect(c.estado().ultimaSincronizacao).toBe(Math.floor(AGORA / 1000));
  });
});

describe('fechamentos', () => {
  it('loggedOut vira sessao_encerrada e apaga a sessão mas não as mensagens', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    armazem.gravarMensagens([linha({ id: 'GUARDADA' })]);
    await abrirPronto(c);

    sockets[0].emitir('connection.update', fechouCom(401));

    expect(c.estado().estado).toBe('sessao_encerrada');
    expect(armazem.lerEstado('sessao_encerrada')).toBe('1');
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
    expect(armazem.mensagem('GUARDADA', '5584900000001@s.whatsapp.net')).not.toBeNull();
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(sockets).toHaveLength(1);
    await expect(c.garantirAtualizado()).rejects.toMatchObject({ codigo: 'sessao_encerrada' });
  });

  it('loggedOut só solta a trava depois de apagar a sessão', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    let travaAoApagar: boolean | null = null;
    const exec = db.exec.bind(db);
    vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql === 'DELETE FROM sessao') travaAoApagar = existsSync(caminhoTrava());
      return exec(sql);
    });
    sockets[0].emitir('connection.update', fechouCom(401));
    expect(travaAoApagar).toBe(true);
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(c.estado().estado).toBe('sessao_encerrada');
  });

  it('outro motivo com operação pendente reabre uma vez; sem operação fica fechado', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const p = c.garantirAtualizado();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', fechouCom(408));
    expect(sockets).toHaveLength(2);
    sockets[1].emitir('connection.update', { connection: 'open' });
    sockets[1].emitir('connection.update', { receivedPendingNotifications: true });
    expect((await p).atualizado).toBe(true);

    // sem operação em andamento: fica fechado e solta a trava
    sockets[1].emitir('connection.update', fechouCom(408));
    expect(sockets).toHaveLength(2);
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(c.estado().estado).toBe('pronto');
  });
});

describe('pareamento', () => {
  it('código de pareamento formatado XXXX-XXXX', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(1);
    expect(metodos(0)).not.toContain('requestPairingCode');
    expect(c.estado().estado).toBe('sincronizando');

    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    expect(await p).toBe('ABCD-EFGH');
    expect(sockets[0].enviados.find((x) => x.metodo === 'requestPairingCode')?.args).toEqual(['5584900000001']);
    expect(c.qrAtual()).toBeNull(); // pareando por código, não por QR
  });

  it('515 depois do pareamento reabre', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;

    // o Baileys grava as credenciais do pareamento e pede para reiniciar
    configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
    configs[0].auth.creds.account = CONTA;
    sockets[0].emitir('creds.update', { me: configs[0].auth.creds.me });
    sockets[0].emitir('connection.update', { isNewLogin: true, qr: undefined });
    sockets[0].emitir('connection.update', fechouCom(515));
    expect(sockets).toHaveLength(2);
    expect(configs[1].auth.creds.me.id).toBe('5584900000001:7@s.whatsapp.net');

    sockets[1].emitir('connection.update', { connection: 'open' });
    sockets[1].emitir('connection.update', { receivedPendingNotifications: true });
    expect(usarSessaoSqlite(db).pareado()).toBe(true);
    expect(armazem.lerEstado('sessao_encerrada')).toBe('0');

    // sincronização inicial: sem ociosidade e estado sincronizando até 100%
    sockets[1].emitir('messaging-history.set', { chats: [], contacts: [], messages: [], progress: 40 });
    await vi.advanceTimersByTimeAsync(OCIOSIDADE_MS + 1);
    expect(metodos(1)).not.toContain('end');
    expect(c.estado()).toMatchObject({ estado: 'sincronizando', progresso: 40 });

    sockets[1].emitir('messaging-history.set', { chats: [], contacts: [], messages: [], progress: 100 });
    expect(c.estado()).toMatchObject({ estado: 'pronto', progresso: 100 });
    await vi.advanceTimersByTimeAsync(OCIOSIDADE_MS);
    expect(metodos(1)).toContain('end');
  });

  it('teto da sincronização inicial volta a contar a ociosidade', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
    configs[0].auth.creds.account = CONTA;
    sockets[0].emitir('connection.update', fechouCom(515));
    sockets[1].emitir('connection.update', { connection: 'open' });
    sockets[1].emitir('messaging-history.set', { chats: [], contacts: [], messages: [], progress: 10 });

    await vi.advanceTimersByTimeAsync(TETO_SYNC_INICIAL_MS);
    expect(c.estado().estado).toBe('pronto');
    expect(metodos(1)).not.toContain('end');
    await vi.advanceTimersByTimeAsync(OCIOSIDADE_MS);
    expect(metodos(1)).toContain('end');
  });

  it('pareamento por QR guarda cada QR recebido', async () => {
    const c = montar();
    const p = c.iniciarPareamentoQr();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    expect(c.qrAtual()).toBe('QR-1');
    sockets[0].emitir('connection.update', { qr: 'QR-2' });
    expect(c.qrAtual()).toBe('QR-2');
  });

  it('parear já pareado é recusado', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await expect(c.parearPorCodigo('5584900000001')).rejects.toMatchObject({ codigo: 'falha' });
    await expect(c.iniciarPareamentoQr()).rejects.toMatchObject({ codigo: 'falha' });
    expect(sockets).toHaveLength(0);
  });
});

describe('pareamento interrompido', () => {
  it('queda depois do pair-success não apaga as credenciais já válidas', async () => {
    const c = montar();
    armazem.gravarEstado('sessao_encerrada', '1'); // pareando de novo depois de o celular desconectar
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
    configs[0].auth.creds.account = CONTA;
    sockets[0].emitir('creds.update', { me: configs[0].auth.creds.me });
    sockets[0].emitir('connection.update', fechouCom(408)); // caiu antes do 515

    expect(usarSessaoSqlite(db).pareado()).toBe(true);
    expect(c.estado().estado).toBe('pronto');
  });

  it('reabertura do 515 que falha mantém as credenciais', async () => {
    let n = 0;
    db = abrirBanco(':memory:');
    armazem = new Armazem(db);
    const c = criarConexao({ armazem, db, pasta, criarSocket: (cfg) => { if (n++ > 0) throw new Error('quebrado'); return fabrica(cfg); } });
    conexao = c;
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
    configs[0].auth.creds.account = CONTA;
    sockets[0].emitir('creds.update', { me: configs[0].auth.creds.me });
    sockets[0].emitir('connection.update', fechouCom(515));

    expect(usarSessaoSqlite(db).pareado()).toBe(true);
    expect(c.estado().estado).toBe('pronto');
    expect(existsSync(caminhoTrava())).toBe(false);
  });

  it('pareamento que cai antes do pair-success apaga as credenciais pela metade', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    configs[0].auth.creds.me = { id: '5584900000001@s.whatsapp.net', name: '~' };
    sockets[0].emitir('creds.update', { me: configs[0].auth.creds.me });
    sockets[0].emitir('connection.update', fechouCom(408));
    expect(usarSessaoSqlite(db).state.creds.me).toBeUndefined();
    expect(c.estado().estado).toBe('nao_conectado');
  });
});

describe('sessão apagada por outro app enquanto esperávamos a trava', () => {
  it('envio não abre socket sem sessão: responde não conectado', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    const envio = c.enviarTexto('5584900000002@s.whatsapp.net', 'oi').catch((e) => e);
    await vi.advanceTimersByTimeAsync(0);
    // o outro app desconecta (apaga a sessão) e solta a trava
    usarSessaoSqlite(db).apagar();
    rmSync(caminhoTrava());
    await vi.advanceTimersByTimeAsync(300);
    expect(await envio).toMatchObject({ codigo: 'nao_conectado', message: NAO_CONECTADO });
    expect(sockets).toHaveLength(0);
    expect(existsSync(caminhoTrava())).toBe(false);
  });

  it('desconectar não abre socket sem sessão', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    const saida = c.desconectar(false);
    await vi.advanceTimersByTimeAsync(0);
    usarSessaoSqlite(db).apagar();
    rmSync(caminhoTrava());
    await vi.advanceTimersByTimeAsync(300);
    expect(await saida).toEqual({ saiuDoCelular: true });
    expect(sockets).toHaveLength(0);
    expect(existsSync(caminhoTrava())).toBe(false);
  });
});

describe('operações com o socket', () => {
  it('enviarTexto com citada monta o quoted', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    const citada = linha({ id: 'C1', participante: '5584900000009@s.whatsapp.net', conteudo: { conversation: 'antes' } });
    expect(await c.enviarTexto('5584900000001@s.whatsapp.net', 'resposta', citada)).toEqual({ id: 'ENVIADA1' });
    const envio = sockets[0].enviados.find((x) => x.metodo === 'sendMessage')!;
    expect(envio.args).toEqual([
      '5584900000001@s.whatsapp.net',
      { text: 'resposta' },
      {
        quoted: {
          key: { remoteJid: '5584900000001@s.whatsapp.net', id: 'C1', fromMe: false, participant: '5584900000009@s.whatsapp.net' },
          message: { conversation: 'antes' },
        },
      },
    ]);
  });

  it('marcarLidas e numeroNoWhatsapp usam o socket aberto', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    await c.marcarLidas('1203@g.us', [{ id: 'A', participante: '5584900000009@s.whatsapp.net' }, { id: 'B', participante: null }]);
    expect(sockets[0].enviados.find((x) => x.metodo === 'readMessages')?.args[0]).toEqual([
      { remoteJid: '1203@g.us', id: 'A', fromMe: false, participant: '5584900000009@s.whatsapp.net' },
      { remoteJid: '1203@g.us', id: 'B', fromMe: false },
    ]);
    expect(await c.numeroNoWhatsapp('5584900000002')).toEqual({ existe: true, jid: '5584900000002@s.whatsapp.net' });
  });

  it('mídia antiga (410) vira midia_indisponivel', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    const baixar = vi.mocked(downloadMediaMessage);
    baixar.mockRejectedValueOnce(Object.assign(new Error('Gone'), { output: { statusCode: 410 } }));
    const audio = linha({ id: 'AU1', conteudo: { audioMessage: { url: 'https://x', mediaKey: 'k' } } });
    await expect(c.baixarMidia(audio)).rejects.toMatchObject({
      codigo: 'midia_indisponivel',
      message: 'A mídia não está mais disponível no WhatsApp (mensagem antiga).',
    });

    baixar.mockResolvedValueOnce(Buffer.from([1, 2, 3]) as any);
    expect([...(await c.baixarMidia(audio))]).toEqual([1, 2, 3]);
    const [msg, tipo, , ctx] = baixar.mock.calls[1] as any[];
    expect(msg.key).toEqual({ remoteJid: audio.jid, id: 'AU1', fromMe: false });
    expect(tipo).toBe('buffer');
    expect(typeof ctx.reuploadRequest).toBe('function');
  });
});

describe('desconectar', () => {
  it('desconectar(true) apaga o banco', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS, arquivo: true });
    mkdirSync(path.join(pasta, 'modelos'));
    writeFileSync(path.join(pasta, 'modelos', 'm.onnx'), 'x');
    writeFileSync(path.join(pasta, 'qr.png'), 'x');
    await abrirPronto(c);

    expect(await c.desconectar(true)).toEqual({ saiuDoCelular: true });

    expect(metodos(0)).toContain('logout');
    for (const nome of ['dados.db', 'dados.db-wal', 'dados.db-shm', 'modelos', 'qr.png', 'trava']) {
      expect(existsSync(path.join(pasta, nome))).toBe(false);
    }
    expect(c.estado().estado).toBe('nao_conectado');
    await expect(c.garantirAtualizado()).rejects.toMatchObject({ codigo: 'nao_conectado' });
  });

  it('só solta a trava depois de apagar a sessão e os arquivos (outro app não relê credenciais que vão sumir)', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS, arquivo: true });
    await abrirPronto(c);
    const travaNaHora: Record<string, boolean> = {};
    const exec = db.exec.bind(db);
    vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql === 'DELETE FROM sessao') travaNaHora.apagarSessao = existsSync(caminhoTrava());
      return exec(sql);
    });
    const close = db.close.bind(db);
    vi.spyOn(db, 'close').mockImplementation(() => {
      travaNaHora.fecharBanco = existsSync(caminhoTrava());
      close();
    });

    expect(await c.desconectar(true)).toEqual({ saiuDoCelular: true });
    expect(travaNaHora).toEqual({ apagarSessao: true, fecharBanco: true });
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(false);
    expect(existsSync(caminhoTrava())).toBe(false);
  });

  it('se apagar a sessão falha, a trava é solta mesmo assim', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    const exec = db.exec.bind(db);
    vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql === 'DELETE FROM sessao') throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR' });
      return exec(sql);
    });
    await expect(c.desconectar(false)).rejects.toThrow('database is locked');
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('desconectar(false) apaga só a sessão', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    armazem.gravarMensagens([linha({ id: 'FICA' })]);
    await abrirPronto(c);
    expect(await c.desconectar(false)).toEqual({ saiuDoCelular: true });
    expect(metodos(0)).toContain('logout');
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
    expect(armazem.mensagem('FICA')).not.toBeNull();
    expect(c.estado().estado).toBe('nao_conectado');
  });

  it('outro app com a conexão aberta: não apaga nada e pede para fechar o outro app', async () => {
    const vivo = () => true;
    db = abrirBanco(path.join(pasta, 'dados.db'));
    armazem = new Armazem(db);
    const s = usarSessaoSqlite(db);
    s.state.creds.me = { id: '5584900000001:1@s.whatsapp.net', name: 'Teste' };
    s.state.creds.account = CONTA;
    s.salvarCreds();
    armazem.gravarEstado('ultima_sincronizacao', String(ANTIGA_MS));
    const dbB = abrirBanco(path.join(pasta, 'dados.db'));
    const b = criarConexao({ armazem: new Armazem(dbB), db: dbB, pasta, criarSocket: fabrica, trava: { pid: 900002, vivo } });
    const a = criarConexao({ armazem, db, pasta, criarSocket: fabrica, trava: { pid: 900001, vivo } });
    conexao = a;
    try {
      await abrirPronto(b); // B fica com a trava e o socket
      for (const apagar of [false, true]) {
        const saida = a.desconectar(apagar).catch((e) => e);
        await vi.advanceTimersByTimeAsync(ESPERA_TRAVA_MS + 500);
        expect(await saida).toMatchObject({
          codigo: 'em_uso',
          message:
            'Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora. Feche-o ou espere uns 3 minutos e peça de novo para desconectar.',
        });
      }
      expect(sockets).toHaveLength(1); // A não abriu socket
      expect(metodos(0)).not.toContain('logout');
      expect(usarSessaoSqlite(dbB).pareado()).toBe(true);
      expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
      expect(JSON.parse(readFileSync(caminhoTrava(), 'utf8')).pid).toBe(900002);
    } finally {
      await b.fechar();
      dbB.close();
    }
  });

  it('não pareado com outro app pareando: não apaga nada', async () => {
    const c = montar({ arquivo: true });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    await expect(c.desconectar(true)).rejects.toMatchObject({ codigo: 'em_uso' });
    expect(existsSync(path.join(pasta, 'dados.db'))).toBe(true);
    expect(sockets).toHaveLength(0);
  });

  it('sem conseguir abrir a conexão: apaga a sessão local e avisa que o celular não soube', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const saida = c.desconectar(false);
    await vi.advanceTimersByTimeAsync(ESPERA_PENDENTES_MS);
    expect(await saida).toEqual({ saiuDoCelular: false });
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
    expect(existsSync(caminhoTrava())).toBe(false);
  });

  it('logout que falha também avisa que o celular não soube', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    (sockets[0].sock as any).logout = async () => { throw new Error('sem rede'); };
    expect(await c.desconectar(false)).toEqual({ saiuDoCelular: false });
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
  });

  it('não pareado e ninguém usando: nada a tirar do celular', async () => {
    const c = montar();
    expect(await c.desconectar(false)).toEqual({ saiuDoCelular: true });
    expect(sockets).toHaveLength(0);
  });
});

describe('logger', () => {
  it('não leva JID, número nem objetos do Baileys para o log', () => {
    const linhas: string[] = [];
    const l = criarLogger('info', { write: (s: string) => { linhas.push(s); } });
    const filho = l.child({ class: 'baileys', jid: '5584900000066@s.whatsapp.net' });
    filho.info({ key: { remoteJid: '5584900000066@s.whatsapp.net' } }, 'para 5584900000066@s.whatsapp.net, 123456789@lid e +55 84 90000-0066');
    filho.warn({ err: new TypeError('5584900000066') }, 'falhou');
    filho.info('grupo 120363000000000000@g.us');
    filho.debug({}, 'abaixo do nível');
    // sem o campo time (epoch em ms), que tem muitos dígitos por natureza
    const tudo = linhas.map((x) => { const { time, ...resto } = JSON.parse(x); return JSON.stringify(resto); }).join('\n');
    expect(tudo).not.toMatch(/\d{6,}|@s\.whatsapp\.net|@lid|@g\.us|remoteJid|baileys/);
    expect(tudo).toContain('[jid]');
    expect(tudo).toContain('[número]');
    expect(tudo).toContain('"erro":"TypeError"');
    expect(linhas).toHaveLength(3);
  });

  it('nível inválido cai para warn', () => {
    expect(criarLogger('barulhento', { write: () => {} }).level).toBe('warn');
    vi.stubEnv('MCP_WHATSAPP_LOG', undefined);
    expect(criarLogger(undefined, { write: () => {} }).level).toBe('warn');
    vi.stubEnv('MCP_WHATSAPP_LOG', 'debug');
    expect(criarLogger(undefined, { write: () => {} }).level).toBe('debug');
  });
});

describe('vários processos no mesmo banco', () => {
  const vivo = () => true;

  it('me sem account (código pedido, pareamento não concluído) não conta como pareado', async () => {
    const c = montar();
    const s = usarSessaoSqlite(db);
    s.state.creds.me = { id: '5584900000001@s.whatsapp.net', name: '~' };
    s.salvarCreds();
    expect(c.estado().estado).toBe('nao_conectado');
    await expect(c.garantirAtualizado()).rejects.toMatchObject({ codigo: 'nao_conectado' });
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    expect(await p).toBe('ABCD-EFGH');
  });

  it('o outro processo vê o pareamento feito pelo primeiro e não apaga a sessão dele', async () => {
    db = abrirBanco(path.join(pasta, 'dados.db'));
    armazem = new Armazem(db);
    const dbB = abrirBanco(path.join(pasta, 'dados.db'));
    const a = criarConexao({ armazem, db, pasta, criarSocket: fabrica, trava: { pid: 900001, vivo } });
    const b = criarConexao({ armazem: new Armazem(dbB), db: dbB, pasta, criarSocket: fabrica, trava: { pid: 900002, vivo } });
    conexao = a;
    try {
      expect(b.estado().estado).toBe('nao_conectado');

      // A começa a parear e fica com a trava
      const pa = a.parearPorCodigo('5584900000001');
      await vi.advanceTimersByTimeAsync(0);
      sockets[0].emitir('connection.update', { qr: 'QR-1' });
      await pa;

      // B (que começou sem sessão) também tenta parear e fica esperando a trava
      const pb = b.parearPorCodigo('5584900000002').catch((e) => e);
      await vi.advanceTimersByTimeAsync(0);

      // A conclui o pareamento e solta a trava
      configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
      configs[0].auth.creds.account = CONTA;
      sockets[0].emitir('creds.update', { me: configs[0].auth.creds.me });
      sockets[0].emitir('connection.update', fechouCom(515));
      sockets[1].emitir('connection.update', { connection: 'open' });
      await a.fechar();

      await vi.advanceTimersByTimeAsync(500);
      expect(await pb).toMatchObject({ codigo: 'falha' });
      expect(sockets).toHaveLength(2); // B não criou socket
      expect(usarSessaoSqlite(dbB).pareado()).toBe(true);
      expect(usarSessaoSqlite(dbB).state.creds.me?.id).toBe('5584900000001:7@s.whatsapp.net');
      expect(existsSync(caminhoTrava())).toBe(false); // B soltou a trava ao desistir
      expect(b.estado().estado).toBe('pronto');
    } finally {
      await b.fechar();
      dbB.close();
    }
  });

  it('o socket nasce com as credenciais atuais do banco, não com as lidas no início', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    // outro processo usou a sessão e avançou os contadores
    const outro = usarSessaoSqlite(db);
    outro.state.creds.nextPreKeyId = 4242;
    outro.state.creds.me = { id: '5584900000001:1@s.whatsapp.net', name: 'Teste', lid: '123:1@lid' };
    outro.salvarCreds();

    await abrirPronto(c);
    expect(configs[0].auth.creds.nextPreKeyId).toBe(4242);
    expect(configs[0].auth.creds.me.lid).toBe('123:1@lid');
  });

  it('sessão apagada por outro processo: este deixa de se ver pareado', async () => {
    const c = montar({ pareado: true, ultimaMs: AGORA });
    expect(c.estado().estado).toBe('pronto');
    usarSessaoSqlite(db).apagar();
    expect(c.estado().estado).toBe('nao_conectado');
    await expect(c.garantirAtualizado()).rejects.toMatchObject({ codigo: 'nao_conectado' });
  });
});

describe('ciclo de vida do socket', () => {
  it('conectar e desconectar esperando a mesma trava não deixam dois sockets vivos', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    const leitura = c.garantirAtualizado();
    const saida = c.desconectar(false);
    await vi.advanceTimersByTimeAsync(0);
    rmSync(caminhoTrava()); // o outro processo solta a trava
    await vi.advanceTimersByTimeAsync(300);

    const vivos = sockets.filter((f) => !f.enviados.some((x) => x.metodo === 'end'));
    expect(vivos).toHaveLength(1);
    vivos[0].emitir('connection.update', { connection: 'open' });
    await saida;
    await leitura;
    expect(vivos[0].enviados.map((x) => x.metodo)).toContain('logout');
    expect(existsSync(caminhoTrava())).toBe(false);
  });

  it('criarSocket que lança solta a trava e não deixa timers', async () => {
    db = abrirBanco(':memory:');
    armazem = new Armazem(db);
    const s = usarSessaoSqlite(db);
    s.state.creds.account = CONTA;
    s.salvarCreds();
    const c = criarConexao({ armazem, db, pasta, criarSocket: () => { throw new Error('quebrado'); } });
    conexao = c;

    expect(await c.garantirAtualizado()).toEqual({ atualizado: false, dadosAte: null });
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await expect(c.enviarTexto('5584900000002@s.whatsapp.net', 'oi')).rejects.toMatchObject({ codigo: 'falha' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sincronizador que falha ao ligar encerra o socket criado e solta a trava', async () => {
    db = abrirBanco(':memory:');
    armazem = new Armazem(db);
    const s = usarSessaoSqlite(db);
    s.state.creds.account = CONTA;
    s.salvarCreds();
    const end = vi.fn(async () => {});
    const c = criarConexao({ armazem, db, pasta, criarSocket: () => ({ ev: {}, end }) as any });
    conexao = c;

    expect((await c.garantirAtualizado()).atualizado).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(end).toHaveBeenCalled();
    expect(existsSync(caminhoTrava())).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('timers e eventos não derrubam o servidor', () => {
  /** Erro como o SQLITE_BUSY que o node:sqlite lança quando outro app segura o banco além da espera. */
  const ocupado = () => Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR' });
  const batida = () => JSON.parse(readFileSync(caminhoTrava(), 'utf8')).batida;

  it('falha ao marcar a sincronização na renovação da trava é ignorada e o timer segue', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    await abrirPronto(c);
    const gravar = vi.spyOn(armazem, 'gravarEstado').mockImplementation(() => {
      throw ocupado();
    });
    try {
      await vi.advanceTimersByTimeAsync(VIDA_TRAVA_MS / 3);
      expect(gravar).toHaveBeenCalledTimes(1);
      expect(batida()).toBe(Date.now()); // a trava foi renovada mesmo assim

      await vi.advanceTimersByTimeAsync(VIDA_TRAVA_MS / 3);
      expect(gravar).toHaveBeenCalledTimes(2); // o timer continua rodando
      expect(batida()).toBe(Date.now());
      expect(c.estado().estado).toBe('pronto');
      expect(metodos(0)).not.toContain('end');
    } finally {
      gravar.mockRestore();
    }
  });

  it('falha de banco num evento do socket não escapa para quem emitiu', async () => {
    const c = montar({ pareado: true, ultimaMs: ANTIGA_MS });
    const p = c.garantirAtualizado();
    await vi.advanceTimersByTimeAsync(0);
    const s = sockets[0];
    s.emitir('connection.update', { connection: 'open' });
    const gravar = vi.spyOn(armazem, 'gravarEstado').mockImplementation(() => {
      throw ocupado();
    });
    try {
      expect(() => s.emitir('connection.update', { receivedPendingNotifications: true })).not.toThrow();
      // a marca é um extra: as pendências chegaram e a leitura segue atualizada
      expect((await p).atualizado).toBe(true);
    } finally {
      gravar.mockRestore();
    }

    db.close(); // daqui em diante toda escrita no banco falha
    expect(() => s.emitir('creds.update', {})).not.toThrow();
    expect(() => s.emitir('connection.update', fechouCom(401))).not.toThrow();
    expect(existsSync(caminhoTrava())).toBe(false); // fechou e soltou a trava antes de apagar a sessão
  });

  it('falha ao gravar o fim do pareamento não impede o resto da abertura', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    configs[0].auth.creds.me = { id: '5584900000001:7@s.whatsapp.net', name: 'Teste' };
    configs[0].auth.creds.account = CONTA;
    sockets[0].emitir('connection.update', fechouCom(515));

    const gravar = armazem.gravarEstado.bind(armazem);
    vi.spyOn(armazem, 'gravarEstado').mockImplementation((chave: string, valor: string) => {
      if (chave === 'sessao_encerrada') throw ocupado();
      gravar(chave, valor);
    });
    sockets[1].emitir('connection.update', { connection: 'open', receivedPendingNotifications: true });
    expect(c.qrAtual()).toBeNull();
    expect(armazem.lerEstado('ultima_sincronizacao')).toBe(String(AGORA)); // as pendências foram tratadas
    expect(c.estado().estado).toBe('sincronizando'); // pareado, trazendo o histórico
  });

  it('trava perdida no meio do pareamento desfaz o pareamento (não fica "sincronizando")', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;
    expect(c.estado().estado).toBe('sincronizando');

    // Outro processo vivo tomou a trava (a nossa ficou velha) e pareou.
    writeFileSync(caminhoTrava(), JSON.stringify({ pid: process.ppid, batida: Date.now() }));
    const outro = usarSessaoSqlite(db);
    outro.state.creds.me = { id: '5584900000009:3@s.whatsapp.net', name: 'Outro' };
    outro.state.creds.account = CONTA;
    outro.salvarCreds();

    await vi.advanceTimersByTimeAsync(VIDA_TRAVA_MS / 3);
    expect(metodos(0)).toContain('end');
    expect(c.estado().estado).not.toBe('sincronizando');
    expect(c.qrAtual()).toBeNull();
    expect(JSON.parse(readFileSync(caminhoTrava(), 'utf8')).pid).toBe(process.ppid); // a do outro ficou
    expect(usarSessaoSqlite(db).state.creds.me?.id).toBe('5584900000009:3@s.whatsapp.net'); // sessão do outro intacta
  });

  it('falha de banco quando o teto do pareamento estoura não derruba nada', async () => {
    const c = montar();
    const p = c.parearPorCodigo('5584900000001');
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].emitir('connection.update', { qr: 'QR-1' });
    await p;

    db.close(); // abortar o pareamento tenta apagar as credenciais pela metade
    await expect(vi.advanceTimersByTimeAsync(TETO_SYNC_INICIAL_MS)).resolves.not.toThrow();
    expect(metodos(0)).toContain('end');
    expect(existsSync(caminhoTrava())).toBe(false);
  });
});
