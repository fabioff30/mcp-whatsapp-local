import type { Ferramenta } from './base.js';
import { transcreverAudio } from './audio.js';
import { buscarMensagens } from './busca.js';
import { buscarContato } from './contatos.js';
import { enviarMensagem, marcarComoLida } from './envio.js';
import { lerConversa, listarConversas } from './conversas.js';
import { pendencias } from './pendencias.js';
import { statusWhatsapp } from './status.js';

export const FERRAMENTAS: Ferramenta<any>[] = [statusWhatsapp, listarConversas, lerConversa, buscarContato, buscarMensagens, pendencias, transcreverAudio, enviarMensagem, marcarComoLida];
