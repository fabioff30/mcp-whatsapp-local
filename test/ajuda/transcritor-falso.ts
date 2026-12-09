import type { Transcritor } from '../../src/transcricao/whisper.js';

type EstadoModelo = ReturnType<Transcritor['estadoModelo']>;

export type TranscritorFalso = Transcritor & {
  chamadas: { metodo: string; args: unknown[] }[];
};

/** Relógio de mentira: `agora` serve de `Deps.agora` e `avancar` move o tempo. */
export function relogioFalso(inicio = new Date('2026-12-01T21:00:00Z')) {
  let ms = inicio.getTime();
  return { agora: () => new Date(ms), avancar: (delta: number) => { ms += delta; } };
}

type Opcoes = {
  /** Cada transcrição avança este relógio em `msPorTranscricao` (para testar o prazo do lote). */
  relogio?: { avancar(ms: number): void };
  msPorTranscricao?: number;
  modelo?: string;
  estadoModelo?: EstadoModelo | (() => EstadoModelo);
  /** Texto fixo ou função que recebe o áudio; rejeitar simula falha. */
  transcrever?: string | ((ogg: Uint8Array) => string | Promise<string>);
  prepararModelo?: () => Promise<void>;
};

/** Transcritor de mentira: pronto por padrão, devolve 'transcrição' e registra as chamadas. */
export function transcritorFalso(o: Opcoes = {}): TranscritorFalso {
  const chamadas: TranscritorFalso['chamadas'] = [];
  return {
    chamadas,
    modelo: o.modelo ?? 'small',
    estadoModelo() {
      chamadas.push({ metodo: 'estadoModelo', args: [] });
      const e = o.estadoModelo ?? { estado: 'pronto', progresso: null };
      return typeof e === 'function' ? e() : e;
    },
    async prepararModelo() {
      chamadas.push({ metodo: 'prepararModelo', args: [] });
      await o.prepararModelo?.();
    },
    async transcrever(ogg) {
      chamadas.push({ metodo: 'transcrever', args: [ogg] });
      o.relogio?.avancar(o.msPorTranscricao ?? 0);
      const t = o.transcrever ?? 'transcrição';
      return typeof t === 'function' ? t(ogg) : t;
    },
  };
}
