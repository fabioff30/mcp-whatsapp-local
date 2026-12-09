import type { DatabaseSync } from 'node:sqlite';
import { BufferJSON } from 'baileys';
import { classificar } from '../dominio/mensagens.js';
import { normalizar } from '../dominio/texto.js';
import type { LinhaContato, LinhaConversa, LinhaMensagem } from '../dominio/tipos.js';

type Linha = Record<string, any>;

const paraJson = (c: Record<string, any> | null): string | null =>
  c == null ? null : JSON.stringify(c, BufferJSON.replacer);
const deJson = (s: string | null): Record<string, any> | null =>
  s == null ? null : JSON.parse(s, BufferJSON.reviver);

function paraMensagem(r: Linha): LinhaMensagem {
  return {
    jid: r.jid,
    id: r.id,
    deMim: !!r.de_mim,
    participante: r.participante ?? null,
    pushName: r.push_name ?? null,
    ts: Number(r.ts),
    tipo: r.tipo,
    conteudo: deJson(r.conteudo),
    jidAlt: r.jid_alt ?? null,
  };
}

function paraConversa(r: Linha): LinhaConversa {
  return {
    jid: r.jid,
    jidAlt: r.jid_alt ?? null,
    nome: r.nome ?? null,
    naoLidas: Number(r.nao_lidas),
    ultimaTs: Number(r.ultima_ts),
    grupo: !!r.grupo,
    arquivada: !!r.arquivada,
    ultima: null,
  };
}

export class Armazem {
  constructor(private readonly db: DatabaseSync) {}

  private transacao(fn: () => void): void {
    // IMMEDIATE: vários processos dividem o arquivo e alguns gravam sem a trava do WhatsApp;
    // pegar o bloqueio de escrita logo no início evita falha de upgrade no meio da transação.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Reescreve a entrada da busca (rowid = mensagens.n) com o texto normalizado. */
  private indexar(n: number, jid: string, id: string, ts: number, conteudo: Record<string, any> | null): void {
    this.db.prepare('DELETE FROM busca WHERE rowid = ?').run(n);
    const texto = conteudo ? normalizar(classificar(conteudo).texto) : '';
    if (texto.trim()) {
      this.db.prepare('INSERT INTO busca (rowid, texto, jid, id, ts) VALUES (?, ?, ?, ?, ?)').run(n, texto, jid, id, ts);
    }
  }

  /**
   * Reescreve a entrada da busca com a transcrição do áudio. Usa rowid = -n para não colidir
   * com a entrada de texto da mesma mensagem (rowid = n).
   */
  private indexarTranscricao(n: number, jid: string, id: string, ts: number, texto: string | null): void {
    this.db.prepare('DELETE FROM busca WHERE rowid = ?').run(-n);
    const norm = texto ? normalizar(texto) : '';
    if (norm.trim()) {
      this.db.prepare('INSERT INTO busca (rowid, texto, jid, id, ts) VALUES (?, ?, ?, ?, ?)').run(-n, norm, jid, id, ts);
    }
  }

  /**
   * Grava em lote. Idempotente: a mesma mensagem duas vezes não duplica. Uma linha apagada ou
   * editada não é sobrescrita (um histórico antigo não desfaz a edição nem ressuscita a apagada),
   * e participante, push name e jid alternativo já conhecidos não são trocados por vazio.
   */
  gravarMensagens(ls: LinhaMensagem[]): void {
    const up = this.db.prepare(
      `INSERT INTO mensagens (jid, id, de_mim, participante, push_name, ts, tipo, conteudo, jid_alt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (jid, id) DO UPDATE SET
         de_mim = excluded.de_mim,
         participante = COALESCE(excluded.participante, mensagens.participante),
         push_name = COALESCE(excluded.push_name, mensagens.push_name),
         ts = excluded.ts, tipo = excluded.tipo, conteudo = excluded.conteudo,
         jid_alt = COALESCE(excluded.jid_alt, mensagens.jid_alt)
       WHERE mensagens.tipo != 'apagada' AND mensagens.editada = 0
       RETURNING n`,
    );
    const tr = this.db.prepare('SELECT texto FROM transcricoes WHERE id = ?');
    this.transacao(() => {
      for (const l of ls) {
        const r = up.get(
          l.jid, l.id, l.deMim ? 1 : 0, l.participante, l.pushName, l.ts, l.tipo, paraJson(l.conteudo), l.jidAlt,
        ) as { n: number } | undefined;
        if (!r) continue; // linha protegida (apagada ou editada): nada muda
        this.indexar(Number(r.n), l.jid, l.id, l.ts, l.conteudo);
        // Se a transcrição chegou antes da mensagem (ou a mensagem foi regravada), reindexa também.
        const t = tr.get(l.id) as { texto: string } | undefined;
        if (t) this.indexarTranscricao(Number(r.n), l.jid, l.id, l.ts, t.texto);
      }
    });
  }

  /** Troca o conteúdo e marca como editada; não ressuscita uma mensagem apagada. */
  editarMensagem(jid: string, id: string, conteudo: Record<string, any>): void {
    this.transacao(() => {
      const r = this.db.prepare('SELECT n, ts, tipo FROM mensagens WHERE jid = ? AND id = ?').get(jid, id) as Linha | undefined;
      if (!r || r.tipo === 'apagada') return;
      this.db.prepare('UPDATE mensagens SET conteudo = ?, tipo = ?, editada = 1 WHERE n = ?')
        .run(paraJson(conteudo), classificar(conteudo).tipo, r.n);
      this.indexar(Number(r.n), jid, id, Number(r.ts), conteudo);
    });
  }

  apagarMensagem(jid: string, id: string): void {
    this.transacao(() => {
      const r = this.db.prepare('SELECT n FROM mensagens WHERE jid = ? AND id = ?').get(jid, id) as Linha | undefined;
      if (!r) return;
      this.db.prepare("UPDATE mensagens SET tipo = 'apagada', conteudo = NULL WHERE n = ?").run(r.n);
      this.db.prepare('DELETE FROM busca WHERE rowid = ?').run(r.n);
      this.db.prepare('DELETE FROM busca WHERE rowid = ?').run(-Number(r.n));
    });
  }

  gravarConversas(cs: (Partial<LinhaConversa> & { jid: string })[]): void {
    const ler = this.db.prepare('SELECT * FROM conversas WHERE jid = ?');
    const gravar = this.db.prepare(
      `INSERT OR REPLACE INTO conversas (jid, jid_alt, nome, nao_lidas, ultima_ts, grupo, arquivada)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.transacao(() => {
      for (const c of cs) {
        const ant = ler.get(c.jid) as Linha | undefined;
        const base = ant ? paraConversa(ant) : {
          jid: c.jid, jidAlt: null, nome: null, naoLidas: 0, ultimaTs: 0,
          grupo: c.jid.endsWith('@g.us'), arquivada: false, ultima: null,
        };
        const m = { ...base, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) } as LinhaConversa;
        gravar.run(m.jid, m.jidAlt, m.nome, m.naoLidas, m.ultimaTs, m.grupo ? 1 : 0, m.arquivada ? 1 : 0);
      }
    });
  }

  removerConversas(jids: string[]): void {
    const del = this.db.prepare('DELETE FROM conversas WHERE jid = ?');
    this.transacao(() => { for (const j of jids) del.run(j); });
  }

  somarNaoLidas(jid: string, delta: number): void {
    this.db.prepare('UPDATE conversas SET nao_lidas = MAX(0, nao_lidas + ?) WHERE jid = ?').run(delta, jid);
  }

  zerarNaoLidas(jid: string): void {
    this.db.prepare('UPDATE conversas SET nao_lidas = 0 WHERE jid = ?').run(jid);
  }

  gravarContatos(cs: (Partial<LinhaContato> & { jid: string })[]): void {
    const ler = this.db.prepare('SELECT * FROM contatos WHERE jid = ?');
    const gravar = this.db.prepare(
      'INSERT OR REPLACE INTO contatos (jid, jid_alt, nome, push_name) VALUES (?, ?, ?, ?)',
    );
    this.transacao(() => {
      for (const c of cs) {
        const ant = ler.get(c.jid) as Linha | undefined;
        const base: LinhaContato = ant
          ? { jid: ant.jid, jidAlt: ant.jid_alt ?? null, nome: ant.nome ?? null, pushName: ant.push_name ?? null }
          : { jid: c.jid, jidAlt: null, nome: null, pushName: null };
        const m = { ...base, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) } as LinhaContato;
        gravar.run(m.jid, m.jidAlt, m.nome, m.pushName);
      }
    });
  }

  /** Liga um @lid ao número de telefone nos dois sentidos, em contatos e conversas. */
  mapearLid(lid: string, pn: string): void {
    this.transacao(() => {
      for (const t of ['contatos', 'conversas']) {
        this.db.prepare(`UPDATE ${t} SET jid_alt = ? WHERE jid = ?`).run(pn, lid);
        this.db.prepare(`UPDATE ${t} SET jid_alt = ? WHERE jid = ?`).run(lid, pn);
      }
    });
  }

  conversas(): LinhaConversa[] {
    const ultima = this.db.prepare('SELECT * FROM mensagens WHERE jid = ? ORDER BY ts DESC, n DESC LIMIT 1');
    return (this.db.prepare('SELECT * FROM conversas').all() as Linha[]).map((r) => {
      const c = paraConversa(r);
      const u = ultima.get(c.jid) as Linha | undefined;
      c.ultima = u ? paraMensagem(u) : null;
      return c;
    });
  }

  contatos(): LinhaContato[] {
    return (this.db.prepare('SELECT * FROM contatos').all() as Linha[]).map((r) => ({
      jid: r.jid, jidAlt: r.jid_alt ?? null, nome: r.nome ?? null, pushName: r.push_name ?? null,
    }));
  }

  mensagens(q: { jid: string; pagina: number; limite: number; gte?: number; lte?: number }):
    { total: number; paginas: number; registros: LinhaMensagem[] } {
    const onde = ['jid = ?'];
    const args: (string | number)[] = [q.jid];
    if (q.gte !== undefined) { onde.push('ts >= ?'); args.push(q.gte); }
    if (q.lte !== undefined) { onde.push('ts <= ?'); args.push(q.lte); }
    const cond = onde.join(' AND ');
    const total = Number((this.db.prepare(`SELECT count(*) AS c FROM mensagens WHERE ${cond}`).get(...args) as Linha).c);
    const limite = Math.max(1, q.limite);
    const pagina = Math.max(1, q.pagina);
    const regs = this.db
      .prepare(`SELECT * FROM mensagens WHERE ${cond} ORDER BY ts DESC, n DESC LIMIT ? OFFSET ?`)
      .all(...args, limite, (pagina - 1) * limite) as Linha[];
    return { total, paginas: Math.ceil(total / limite), registros: regs.map(paraMensagem) };
  }

  mensagem(id: string, jid?: string): LinhaMensagem | null {
    const r = jid
      ? this.db.prepare('SELECT * FROM mensagens WHERE id = ? AND jid = ?').get(id, jid)
      : this.db.prepare('SELECT * FROM mensagens WHERE id = ? ORDER BY ts DESC LIMIT 1').get(id);
    return r ? paraMensagem(r as Linha) : null;
  }

  /** Conversa cujo jid ou jidAlt é o número informado; a de atividade mais recente. */
  jidPorNumero(pnJid: string): string | null {
    const r = this.db
      .prepare('SELECT jid FROM conversas WHERE jid = ? OR jid_alt = ? ORDER BY ultima_ts DESC LIMIT 1')
      .get(pnJid, pnJid) as { jid: string } | undefined;
    return r?.jid ?? null;
  }

  maisAntigaTs(): number | null {
    const r = this.db.prepare('SELECT MIN(ts) AS t FROM mensagens').get() as { t: number | null };
    return r.t == null ? null : Number(r.t);
  }

  lerEstado(chave: string): string | null {
    const r = this.db.prepare('SELECT valor FROM estado WHERE chave = ?').get(chave) as { valor: string } | undefined;
    return r?.valor ?? null;
  }

  gravarEstado(chave: string, valor: string): void {
    this.db.prepare('INSERT OR REPLACE INTO estado (chave, valor) VALUES (?, ?)').run(chave, valor);
  }

  /** Registra um envio e devolve o número da linha, para `cancelarEnvio`. */
  registrarEnvio(ts: number): number {
    return Number(this.db.prepare('INSERT INTO envios (ts) VALUES (?)').run(ts).lastInsertRowid);
  }

  /** Desfaz um envio reservado que sabidamente não saiu. */
  cancelarEnvio(rowid: number): void {
    this.db.prepare('DELETE FROM envios WHERE rowid = ?').run(rowid);
  }

  enviosDesde(ts: number): number {
    return Number((this.db.prepare('SELECT count(*) AS c FROM envios WHERE ts >= ?').get(ts) as Linha).c);
  }

  gravarTranscricao(t: { id: string; jid: string; texto: string; modelo: string }): void {
    this.transacao(() => {
      this.db
        .prepare('INSERT OR REPLACE INTO transcricoes (id, jid, texto, modelo, criada_em) VALUES (?, ?, ?, ?, ?)')
        .run(t.id, t.jid, t.texto, t.modelo, Math.floor(Date.now() / 1000));
      const m = this.db.prepare('SELECT n, ts FROM mensagens WHERE jid = ? AND id = ?').get(t.jid, t.id) as Linha | undefined;
      if (m) this.indexarTranscricao(Number(m.n), t.jid, t.id, Number(m.ts), t.texto);
    });
  }

  transcricao(id: string): string | null {
    const r = this.db.prepare('SELECT texto FROM transcricoes WHERE id = ?').get(id) as { texto: string } | undefined;
    return r?.texto ?? null;
  }

  /** Mensagens cujo texto (ou transcrição) contém o termo, sem acento e sem caixa; mais recentes primeiro. */
  buscar(q: { termo: string; jid?: string; gte: number; lte: number; limite: number }): LinhaMensagem[] {
    const alvo = normalizar(q.termo).trim();
    const tokens = normalizar(q.termo).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!tokens.length) return [];
    // Cada token vira uma frase entre aspas com prefixo; assim operadores do FTS5 viram texto comum.
    const fts = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');
    const onde = ['busca MATCH ?', 'ts >= ?', 'ts <= ?'];
    const args: (string | number)[] = [fts, q.gte, q.lte];
    if (q.jid) { onde.push('jid = ?'); args.push(q.jid); }
    const candidatas = this.db
      .prepare(`SELECT rowid AS r FROM busca WHERE ${onde.join(' AND ')} ORDER BY ts DESC LIMIT 500`)
      .all(...args) as { r: number }[];
    const porN = this.db.prepare('SELECT * FROM mensagens WHERE n = ?');
    const transc = this.db.prepare('SELECT texto FROM transcricoes WHERE id = ?');
    const vistos = new Set<number>();
    const achadas: LinhaMensagem[] = [];
    for (const { r } of candidatas) {
      const n = Math.abs(Number(r));
      if (vistos.has(n)) continue;
      vistos.add(n);
      const row = porN.get(n) as Linha | undefined;
      if (!row) continue;
      const msg = paraMensagem(row);
      const textos = [msg.conteudo ? classificar(msg.conteudo).texto : ''];
      const t = transc.get(msg.id) as { texto: string } | undefined;
      if (t) textos.push(t.texto);
      if (!textos.some((x) => normalizar(x).includes(alvo))) continue;
      achadas.push(msg);
      if (achadas.length >= q.limite) break;
    }
    return achadas;
  }

  /**
   * Conversas em que a última mensagem (sem reações e apagadas) é de outra pessoa e cai no período.
   * "Minha última resposta" também ignora reações e apagadas, para que `recebidas` nunca fique vazia.
   */
  pendencias(q: { gte: number; lte: number; incluirGrupos: boolean; limiteConversas: number; mensagensPorConversa: number }):
    { conversa: LinhaConversa; esperandoDesde: number; recebidas: LinhaMensagem[] }[] {
    const ultima = this.db.prepare(
      `SELECT * FROM mensagens WHERE jid = ? AND tipo NOT IN ('reacao', 'apagada') ORDER BY ts DESC, n DESC LIMIT 1`,
    );
    const minhaUltima = this.db.prepare(
      `SELECT ts, n FROM mensagens WHERE jid = ? AND de_mim = 1 AND tipo NOT IN ('reacao', 'apagada') ORDER BY ts DESC, n DESC LIMIT 1`,
    );
    const depois = (ordem: 'ASC' | 'DESC', limite: boolean) => this.db.prepare(
      `SELECT * FROM mensagens WHERE jid = ? AND de_mim = 0 AND tipo != 'reacao' AND (ts > ? OR (ts = ? AND n > ?))
       ORDER BY ts ${ordem}, n ${ordem}${limite ? ' LIMIT ?' : ''}`,
    );
    const recentes = depois('DESC', true);
    const primeira = depois('ASC', true);
    const resultado: { conversa: LinhaConversa; esperandoDesde: number; recebidas: LinhaMensagem[] }[] = [];
    const cs = this.db.prepare('SELECT * FROM conversas WHERE arquivada = 0').all() as Linha[];
    for (const c of cs) {
      if (c.grupo && !q.incluirGrupos) continue;
      const u = ultima.get(c.jid) as Linha | undefined;
      if (!u || u.de_mim || Number(u.ts) < q.gte || Number(u.ts) > q.lte) continue;
      const eu = minhaUltima.get(c.jid) as Linha | undefined;
      const ts = eu ? Number(eu.ts) : -1;
      const n = eu ? Number(eu.n) : -1;
      const primeiraRecebida = primeira.get(c.jid, ts, ts, n, 1) as Linha | undefined;
      if (!primeiraRecebida) continue;
      const recebidas = (recentes.all(c.jid, ts, ts, n, Math.max(1, q.mensagensPorConversa)) as Linha[])
        .reverse().map(paraMensagem);
      const conversa = paraConversa(c);
      conversa.ultima = paraMensagem(u);
      resultado.push({ conversa, esperandoDesde: Number(primeiraRecebida.ts), recebidas });
    }
    resultado.sort((a, b) => a.esperandoDesde - b.esperandoDesde);
    return resultado.slice(0, q.limiteConversas);
  }
}
