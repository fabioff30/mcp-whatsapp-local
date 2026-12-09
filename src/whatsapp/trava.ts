import { randomUUID } from 'node:crypto';
import { chmodSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { VIDA_TRAVA_MS } from '../config.js';

const INTERVALO_MS = 250;
/** Depois disso a guarda de tomada é considerada abandonada (processo morreu no meio). */
const VIDA_GUARDA_MS = 5_000;
/**
 * Arquivo ilegível só conta como velho depois disso. Cobre o caso raro em que a
 * criação direta (fallback sem link) deixa o arquivo vazio por um instante.
 * Usa o relógio real, pois o mtime vem do sistema de arquivos.
 */
const CARENCIA_ILEGIVEL_MS = 2_000;

export interface OpcoesTrava {
  vidaMs?: number;
  pid?: number;
  agora?: () => number;
  vivo?: (pid: number) => boolean;
}

interface Conteudo {
  pid: number;
  batida: number;
  /** Instância dona; null numa trava de versão antiga (que nunca conta como nossa). */
  id: string | null;
}

/** Consulta o sistema: EPERM quer dizer que o processo existe, só não é nosso. */
function pidVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Trava de arquivo: só um processo por vez fica com o socket do WhatsApp.
 * Quem segura precisa chamar renovar() de tempos em tempos; uma trava cujo
 * dono morreu ou parou de renovar é tomada pelo próximo.
 *
 * O dono é a instância, não só o processo: o arquivo guarda o pid (para saber
 * se o dono está vivo) e um id aleatório desta instância. Num mesmo processo
 * pode haver uma conexão velha, ainda terminando uma chamada, e uma nova; a
 * velha não pode soltar, renovar nem tomar como sua a trava da nova.
 */
export class Trava {
  private readonly vidaMs: number;
  private readonly pid: number;
  private readonly agora: () => number;
  private readonly vivo: (pid: number) => boolean;
  private readonly guarda: string;
  private readonly id = randomUUID();

  constructor(
    private readonly caminho: string,
    opts: OpcoesTrava = {},
  ) {
    this.vidaMs = opts.vidaMs ?? VIDA_TRAVA_MS;
    this.pid = opts.pid ?? process.pid;
    this.agora = opts.agora ?? Date.now;
    this.vivo = opts.vivo ?? pidVivo;
    this.guarda = `${caminho}.tomada`;
  }

  /** Cria a trava; se já existe e está velha, toma. */
  tentar(): boolean {
    if (this.criar()) return true;
    if (this.seguraViva()) return this.dona();
    return this.tomar();
  }

  /** Tenta a cada 250 ms até conseguir ou esgotar esperaMs. */
  async adquirir(esperaMs: number): Promise<boolean> {
    const limite = Date.now() + esperaMs;
    for (;;) {
      if (this.tentar()) return true;
      if (Date.now() >= limite) return false;
      await dormir(INTERVALO_MS);
    }
  }

  /** Reescreve a batida. Não faz nada se outro processo é o dono. */
  renovar(): void {
    if (!this.dona()) return;
    // Troca atômica: quem lê nunca vê um arquivo pela metade (que contaria como velho).
    const temp = `${this.caminho}.${this.id}.tmp`;
    try {
      this.escrever(temp, 'w');
      renameSync(temp, this.caminho);
    } catch {
      try {
        unlinkSync(temp);
      } catch {
        /* nada a limpar */
      }
    }
  }

  /** Apaga a trava só se este processo for o dono. */
  liberar(): void {
    if (!this.dona()) return;
    try {
      unlinkSync(this.caminho);
    } catch {
      /* já sumiu */
    }
  }

  dona(): boolean {
    const atual = this.ler();
    return atual !== null && atual.pid === this.pid && atual.id === this.id;
  }

  /** Outro processo vivo segura a trava agora (uma trava velha ou ausente não conta). */
  emUsoPorOutro(): boolean {
    return this.seguraViva() && !this.dona();
  }

  private velha(c: Conteudo): boolean {
    return this.agora() - c.batida > this.vidaMs || !this.vivo(c.pid);
  }

  /** Há uma trava que não pode ser tomada: dono vivo e recente, ou arquivo ilegível ainda fresco. */
  private seguraViva(): boolean {
    const atual = this.ler();
    if (atual) return !this.velha(atual);
    try {
      return Date.now() - statSync(this.caminho).mtimeMs <= CARENCIA_ILEGIVEL_MS;
    } catch {
      return false; // sumiu
    }
  }

  /** Arquivo ausente ou ilegível volta null. */
  private ler(): Conteudo | null {
    try {
      const j = JSON.parse(readFileSync(this.caminho, 'utf8')) as Partial<Conteudo>;
      if (typeof j.pid === 'number' && typeof j.batida === 'number') {
        return { pid: j.pid, batida: j.batida, id: typeof j.id === 'string' ? j.id : null };
      }
    } catch {
      /* ausente ou corrompido */
    }
    return null;
  }

  private escrever(destino: string, flag: 'wx' | 'w'): void {
    const corpo: Conteudo = { pid: this.pid, batida: this.agora(), id: this.id };
    writeFileSync(destino, JSON.stringify(corpo), { flag, mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(destino, 0o600);
  }

  /**
   * Criação exclusiva e atômica: o conteúdo completo é escrito num temporário e
   * só então ligado ao caminho final com link (falha com EEXIST se já existe).
   * Assim ninguém nunca lê a trava vazia ou pela metade. Em sistemas de arquivos
   * sem suporte a link, cai para a escrita direta com 'wx'; a carência para
   * arquivo ilegível (CARENCIA_ILEGIVEL_MS) cobre a janela desse caso.
   */
  private criar(): boolean {
    const temp = `${this.caminho}.${this.id}.novo`;
    try {
      this.escrever(temp, 'w');
    } catch (e) {
      return this.criarDireto(e);
    }
    try {
      linkSync(temp, this.caminho);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      return this.criarDireto(e);
    } finally {
      try {
        unlinkSync(temp);
      } catch {
        /* nada a limpar */
      }
    }
  }

  private criarDireto(_causa: unknown): boolean {
    try {
      this.escrever(this.caminho, 'wx');
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw e;
    }
  }

  /**
   * Tomada de trava velha, segura contra dois processos que a viram velha ao
   * mesmo tempo. Sem cuidado, os dois apagariam e um apagaria a trava nova do
   * outro. Por isso a tomada passa por uma guarda criada com 'wx': só um entra;
   * dentro dela relemos a trava (pode já ter sido tomada), apagamos a velha e
   * criamos a nossa com 'wx'. Quem não pegou a guarda devolve false e tenta de
   * novo na próxima volta do adquirir().
   */
  private tomar(): boolean {
    try {
      this.escrever(this.guarda, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      this.limparGuardaAbandonada();
      return false;
    }
    try {
      if (this.seguraViva()) return this.dona();
      try {
        unlinkSync(this.caminho);
      } catch {
        /* já sumiu */
      }
      return this.criar();
    } finally {
      try {
        unlinkSync(this.guarda);
      } catch {
        /* nada a limpar */
      }
    }
  }

  /** Se um processo morreu segurando a guarda, ela não pode travar todo mundo para sempre. */
  private limparGuardaAbandonada(): void {
    try {
      if (Date.now() - statSync(this.guarda).mtimeMs > VIDA_GUARDA_MS) {
        unlinkSync(this.guarda);
      }
    } catch {
      /* outro processo limpou antes */
    }
  }
}
