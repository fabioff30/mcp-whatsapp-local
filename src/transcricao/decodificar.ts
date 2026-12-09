import { OggOpusDecoder } from 'ogg-opus-decoder';
import { ErroEntrada } from '../dominio/erros.js';

const TAXA = 16_000;

/**
 * Decodifica um áudio Ogg/Opus (nota de voz do WhatsApp) para PCM mono em float32 a 16 kHz,
 * que é o formato que o Whisper espera. Lança ErroEntrada se não for Ogg/Opus válido.
 */
export async function oggOpusParaPcm16k(ogg: Uint8Array): Promise<Float32Array> {
  const decodificador = new OggOpusDecoder({ sampleRate: TAXA } as ConstructorParameters<typeof OggOpusDecoder>[0]) // `sampleRate` existe, mas falta nos tipos;
  try {
    await decodificador.ready;
    const { channelData } = await decodificador.decode(ogg);
    const canais = channelData as Float32Array[];
    const total = canais[0]?.length ?? 0;
    if (canais.length === 0 || total === 0) throw new Error('sem amostras');
    // Mistura os canais em um só (as notas de voz já são mono; isto cobre o resto)
    const mono = new Float32Array(total);
    for (const canal of canais) for (let i = 0; i < total; i++) mono[i] += canal[i] / canais.length;
    return mono;
  } catch {
    throw new ErroEntrada('Formato de áudio não suportado.');
  } finally {
    // libera a memória do WASM; erro aqui não deve esconder o resultado
    try { await decodificador.free(); } catch { /* nada a fazer */ }
  }
}
