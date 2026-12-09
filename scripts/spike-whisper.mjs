// Ferramenta de medição do Whisper local (spike). Uso:
//   node scripts/spike-whisper.mjs <wasm|cpu> <small|base> [arquivo.ogg]
// Imprime o tempo de carga, o tempo de transcrição e o texto.
// Os modelos vão para um diretório temporário, nunca para o repositório.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [dispositivo = 'wasm', modelo = 'small', arquivo = 'test/fixtures/audio/fala-pt.ogg'] =
  process.argv.slice(2);

// Em Node o transformers.js só oferece 'cpu' (onnxruntime-node, nativo) e rejeita 'wasm'.
// Para forçar o onnxruntime-web (WASM), escondemos por um instante que isto é Node
// (process.release.name) enquanto o módulo é carregado; ele então escolhe o ramo "web".
let restaurarNome;
if (dispositivo === 'wasm') {
  const nomeOriginal = process.release.name;
  Object.defineProperty(process.release, 'name', { value: 'forcar-wasm', configurable: true });
  restaurarNome = () =>
    Object.defineProperty(process.release, 'name', { value: nomeOriginal, configurable: true });
}

const { readFile } = await import('node:fs/promises');
const { pipeline, env } = await import('@huggingface/transformers');
restaurarNome?.();
const { OggOpusDecoder } = await import('ogg-opus-decoder');
if (dispositivo === 'wasm') {
  // aponta para os .wasm do pacote instalado (o padrão é o CDN)
  const ort = env.backends.onnx;
  ort.wasm.wasmPaths = new URL('../node_modules/onnxruntime-web/dist/', import.meta.url).href;
  ort.wasm.numThreads = 1;
}

env.cacheDir = process.env.SPIKE_CACHE ?? join(tmpdir(), 'spike-whisper-cache');
env.allowLocalModels = false;

// Decodifica o Ogg/Opus para PCM float32 mono a 16 kHz
const decodificador = new OggOpusDecoder({ sampleRate: 16000 });
await decodificador.ready;
const { channelData } = await decodificador.decode(new Uint8Array(await readFile(arquivo)));
await decodificador.free();
const mono = new Float32Array(channelData[0].length);
for (const canal of channelData) for (let i = 0; i < mono.length; i++) mono[i] += canal[i] / channelData.length;

const t0 = performance.now();
const transcritor = await pipeline('automatic-speech-recognition', `onnx-community/whisper-${modelo}`, {
  dtype: 'q8',
  device: dispositivo,
});
const carga = performance.now() - t0;

const t1 = performance.now();
const { text } = await transcritor(mono, { language: 'portuguese', task: 'transcribe' });
const transcricao = performance.now() - t1;

console.log(JSON.stringify({ dispositivo, modelo, segundosAudio: +(mono.length / 16000).toFixed(1),
  cargaMs: Math.round(carga), transcricaoMs: Math.round(transcricao), texto: text.trim() }));
