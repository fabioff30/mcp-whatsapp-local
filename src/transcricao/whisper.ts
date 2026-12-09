import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { oggOpusParaPcm16k } from './decodificar.js';
import { carregarTransformers } from './runtime-wasm.js';

export interface Transcritor {
  readonly modelo: string;
  /** progresso: porcentagem (0 a 100) do download; null quando não há download em andamento. */
  estadoModelo(): { estado: 'ausente' | 'baixando' | 'pronto'; progresso: number | null };
  /** Idempotente: baixa o modelo em `pastaModelos` (se faltar) e o carrega. */
  prepararModelo(): Promise<void>;
  transcrever(ogg: Uint8Array): Promise<string>;
}

/** Arquivos que precisam existir no cache para o modelo contar como baixado (dtype q8). */
const ARQUIVOS_DO_MODELO = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
];

interface Reconhecedor {
  (audio: Float32Array, opcoes: Record<string, unknown>): Promise<{ text: string } | { text: string }[]>;
}

export function criarTranscritorLocal(o: { pastaModelos: string; modelo: 'small' | 'base' }): Transcritor {
  const idModelo = `onnx-community/whisper-${o.modelo}`;
  let baixando = false;
  let pronto = false;
  let progresso: number | null = null;
  let preparo: Promise<void> | undefined;
  let reconhecedor: Reconhecedor | undefined;
  // O WASM roda numa thread só; uma transcrição por vez.
  let fila: Promise<unknown> = Promise.resolve();

  const noDisco = () => ARQUIVOS_DO_MODELO.every((a) => existsSync(join(o.pastaModelos, idModelo, a)));

  async function preparar(): Promise<void> {
    const { pipeline, env } = await carregarTransformers();
    env.cacheDir = o.pastaModelos;
    env.allowLocalModels = false;
    const porArquivo = new Map<string, { carregado: number; total: number }>();
    baixando = !noDisco();
    progresso = baixando ? 0 : null;
    try {
      reconhecedor = (await pipeline('automatic-speech-recognition', idModelo, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (e: any) => {
          if (e?.status !== 'progress' || !e.file || !(e.total > 0)) return;
          porArquivo.set(e.file, { carregado: e.loaded, total: e.total });
          let c = 0;
          let t = 0;
          for (const v of porArquivo.values()) { c += v.carregado; t += v.total; }
          if (baixando && t > 0) progresso = Math.min(100, Math.round((c / t) * 100));
        },
      })) as unknown as Reconhecedor;
      pronto = true;
    } finally {
      baixando = false;
      progresso = null;
    }
  }

  return {
    modelo: o.modelo,
    estadoModelo() {
      if (pronto) return { estado: 'pronto', progresso: null };
      if (baixando) return { estado: 'baixando', progresso };
      return { estado: noDisco() ? 'pronto' : 'ausente', progresso: null };
    },
    prepararModelo() {
      preparo ??= preparar().catch((e) => {
        preparo = undefined; // a próxima chamada tenta de novo
        throw e;
      });
      return preparo;
    },
    async transcrever(ogg) {
      const pcm = await oggOpusParaPcm16k(ogg); // falha cedo se o formato for inválido
      await this.prepararModelo();
      const execucao = fila.then(async () => {
        const r = await reconhecedor!(pcm, {
          language: 'portuguese',
          task: 'transcribe',
          chunk_length_s: 30,
          stride_length_s: 5,
        });
        return (Array.isArray(r) ? r.map((x) => x.text).join(' ') : r.text).trim();
      });
      fila = execucao.catch(() => {});
      return execucao;
    },
  };
}
